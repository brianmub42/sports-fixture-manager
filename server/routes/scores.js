import { Router } from 'express';
import { query } from '../db.js';
import { authMiddleware, requireScorekeeperOrAdmin } from '../middleware/auth.js';
import { notifyScoreUpdate, checkAndNotifyLeaderChange } from '../services/notificationService.js';
import { classifySport } from '../lib/sportClassifier.js';
import { normalizeScoreSubmission } from '../lib/scoringEngine.js';

const router = Router();
const pendingScores = new Map();

// PATCH /api/scores/:id (Scorekeeper/Admin)
router.patch('/:id', authMiddleware, requireScorekeeperOrAdmin, async (req, res) => {
  const { score_a, score_b, score_details, winner_id: winnerIdOverride, playerId, pointsScored } = req.body;
  const isLiveUpdate = req.body.is_live === true || req.body.status === 'live' || req.body.status === 'in_progress';
  const requestId = req.body.requestId || req.body.request_id || req.headers['idempotency-key'] || req.headers['x-request-id'];
  const fixtureId = req.params.id;
  const detailsHash = score_details ? JSON.stringify(score_details) : 'nodetails';
  const key = `score:${fixtureId}:${score_a}:${score_b}:${detailsHash}:${winnerIdOverride || 'auto'}:${playerId || 'none'}:${pointsScored || 0}:${isLiveUpdate ? 'live' : 'final'}:${requestId || ''}`;

  if (pendingScores.has(key)) {
    console.log('[Idempotency] Duplicate score request detected, sharing promise for key:', key);
    try {
      const result = await pendingScores.get(key);
      return res.json(result);
    } catch (err) {
      if (err.code === 'RESULT_CONFLICT') {
        return res.status(409).json({
          error: err.message,
          code: err.code,
          existingResult: err.existingResult
        });
      }
      return res.status(err.message === 'Fixture not found' ? 404 : 500).json({ error: err.message });
    }
  }

  const promise = (async () => {
    // Get fixture details with team names and sport scoring rules
    const fixtureRes = await query(`
      SELECT f.*, ta.name as team_a_name, tb.name as team_b_name, o.slug as org_slug,
             s.name as sport_name, s.scoring_system, s.scoring_rules
      FROM fixtures f
      LEFT JOIN teams ta ON f.team_a_id = ta.id
      LEFT JOIN teams tb ON f.team_b_id = tb.id
      LEFT JOIN sports s ON f.sport_id = s.id
      LEFT JOIN organizations o ON f.organization_id = o.id
      WHERE f.id = $1 AND f.organization_id = $2
    `, [fixtureId, req.orgId]);
    const fixture = fixtureRes.rows[0];

    if (!fixture) throw new Error('Fixture not found');

    // Check if result is already finalized (only reject if not an in-progress live update)
    if ((fixture.status === 'completed' || fixture.status === 'draw') && !isLiveUpdate) {
      // Check if it's a retry of the same requestId
      if (requestId && fixture.last_request_id === requestId) {
        console.log('[Idempotency] Request is a retry of a completed submission. Returning recorded result.');
        return {
          success: true,
          fixtureId,
          score_a: fixture.score_a,
          score_b: fixture.score_b,
          score_details: fixture.score_details,
          winner_id: fixture.winner_id,
          status: fixture.status
        };
      }
      // Otherwise, raise conflict
      const err = new Error('Result already recorded for this fixture');
      err.code = 'RESULT_CONFLICT';
      err.existingResult = {
        score_a: fixture.score_a,
        score_b: fixture.score_b,
        score_details: fixture.score_details,
        submittedBy: fixture.submitted_by,
        submittedAt: fixture.submitted_at
      };
      throw err;
    }

    const sportProfile = classifySport(fixture.sport_name, {
      scoring_system: fixture.scoring_system,
      scoring_rules: fixture.scoring_rules
    });

    const normalized = normalizeScoreSubmission({
      scoringSystem: sportProfile.scoring_system,
      scoringRules: sportProfile.scoring_rules,
      scoreA: score_a,
      scoreB: score_b,
      scoreDetails: score_details,
      existingDetails: fixture.score_details,
      teamAId: fixture.team_a_id,
      teamBId: fixture.team_b_id,
      winnerIdOverride,
      isLive: isLiveUpdate
    });

    const finalScoreA = normalized.score_a;
    const finalScoreB = normalized.score_b;
    const finalDetails = normalized.score_details;
    const winnerId = normalized.winner_id;
    const status = normalized.status;

    // Update fixture
    await query(`
      UPDATE fixtures 
      SET score_a = $1, score_b = $2, score_details = $3, winner_id = $4, status = $5, submitted_by = $6, 
          submitted_at = CASE WHEN $5 IN ('completed', 'draw') THEN NOW() ELSE submitted_at END,
          last_request_id = $7, updated_at = NOW()
      WHERE id = $8
    `, [
      finalScoreA,
      finalScoreB,
      finalDetails ? JSON.stringify(finalDetails) : null,
      winnerId,
      status,
      req.user.name || req.user.email || 'Official',
      requestId || null,
      fixtureId
    ]);

    // Log the change
    await query(`
      INSERT INTO score_logs (fixture_id, user_id, old_score_a, old_score_b, new_score_a, new_score_b)
      VALUES ($1, $2, $3, $4, $5, $6)
    `, [fixtureId, req.user.id, fixture.score_a, fixture.score_b, finalScoreA, finalScoreB]);

    // Record player stat if provided
    if (playerId) {
      await query(`
        INSERT INTO player_stats (fixture_id, player_id, points_scored)
        VALUES ($1, $2, $3)
      `, [fixtureId, playerId, pointsScored || 1]);
    }

    // If final, auto-advance playoff winner if applicable
    if (!isLiveUpdate && winnerId && fixture.round) {
      const roundName = fixture.round; // e.g. "Quarter-final 1"
      
      const nextMatchRes = await query(`
        SELECT id, notes FROM fixtures
        WHERE sport_id = $1 AND organization_id = $2 AND status = 'upcoming' AND notes LIKE '%source:%'
      `, [fixture.sport_id, req.orgId]);
      
      for (const nextMatch of nextMatchRes.rows) {
        const notes = nextMatch.notes || '';
        let updated = false;
        let updateField = '';
        
        if (notes.includes(`team_a=${roundName}`)) {
          updateField = 'team_a_id';
          updated = true;
        } else if (notes.includes(`team_b=${roundName}`)) {
          updateField = 'team_b_id';
          updated = true;
        }
        
        if (updated) {
          await query(`
            UPDATE fixtures
            SET ${updateField} = $1, updated_at = NOW()
            WHERE id = $2
          `, [winnerId, nextMatch.id]);
          
          if (req.io) {
            req.io.to(`tenant-${req.orgId}`).emit('score-updated', { fixtureId: nextMatch.id, score_a: null, score_b: null, winner_id: null });
          }
        }
      }
    }

    // Broadcast update
    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('score-updated', {
        fixtureId,
        score_a: finalScoreA,
        score_b: finalScoreB,
        score_details: finalDetails,
        winner_id: winnerId,
        status
      });
      req.io.to(`tenant-${req.orgId}`).emit('fixture-updated', {
        id: fixtureId,
        score_a: finalScoreA,
        score_b: finalScoreB,
        score_details: finalDetails,
        status,
        winner_id: winnerId
      });
    }

    // Invalidate standings cache on write
    try {
      const cacheKeys = await req.redisClient.keys(`leaderboard:${req.orgId}:*`);
      if (cacheKeys.length > 0) {
        await req.redisClient.del(cacheKeys);
        console.log(`[Cache Invalidation] Cleared ${cacheKeys.length} keys for tenant ${req.orgId}`);
      }
    } catch (err) {
      console.error('Redis cache invalidation error:', err);
    }

    // Dispatch push notifications to followers if finalized
    if (!isLiveUpdate) {
      notifyScoreUpdate({
        orgId: req.orgId,
        orgSlug: fixture.org_slug || req.orgSlug,
        fixture,
        oldScoreA: fixture.score_a,
        oldScoreB: fixture.score_b,
        newScoreA: finalScoreA,
        newScoreB: finalScoreB,
        scoreSummary: normalized.summary,
        status
      }).catch(err => console.error('[Push Service] Score notification error:', err));

      checkAndNotifyLeaderChange({
        orgId: req.orgId,
        orgSlug: fixture.org_slug || req.orgSlug
      }).catch(err => console.error('[Push Service] Leader check error:', err));
    }

    return {
      success: true,
      fixtureId,
      score_a: finalScoreA,
      score_b: finalScoreB,
      score_details: finalDetails,
      winner_id: winnerId,
      status,
      is_live: isLiveUpdate
    };
  })();

  pendingScores.set(key, promise);

  try {
    const result = await promise;
    res.json(result);
  } catch (err) {
    if (err.code === 'RESULT_CONFLICT') {
      res.status(409).json({
        error: err.message,
        code: err.code,
        existingResult: err.existingResult
      });
    } else {
      res.status(err.message === 'Fixture not found' ? 404 : 500).json({ error: err.message });
    }
  } finally {
    // Automatically clean up the map entry after 10 seconds
    setTimeout(() => {
      pendingScores.delete(key);
    }, 10000);
  }
});

// PATCH /api/scores/:id/status (Scorekeeper/Admin - Quick status transition e.g. live, upcoming)
router.patch('/:id/status', authMiddleware, requireScorekeeperOrAdmin, async (req, res) => {
  try {
    const fixtureId = req.params.id;
    const { status } = req.body;
    const allowed = ['upcoming', 'live', 'in_progress', 'completed', 'draw', 'cancelled'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Allowed: ${allowed.join(', ')}` });
    }

    const fixtureRes = await query('SELECT * FROM fixtures WHERE id = $1 AND organization_id = $2', [fixtureId, req.orgId]);
    if (fixtureRes.rows.length === 0) {
      return res.status(404).json({ error: 'Fixture not found' });
    }

    const fixture = fixtureRes.rows[0];
    let winnerId = fixture.winner_id;
    if (status === 'completed') {
      if (fixture.score_a > fixture.score_b) winnerId = fixture.team_a_id;
      else if (fixture.score_b > fixture.score_a) winnerId = fixture.team_b_id;
    } else if (status === 'upcoming' || status === 'live' || status === 'in_progress') {
      winnerId = null;
    }

    const updateRes = await query(`
      UPDATE fixtures
      SET status = $1, winner_id = $2, updated_at = NOW()
      WHERE id = $3 AND organization_id = $4
      RETURNING *
    `, [status, winnerId, fixtureId, req.orgId]);

    const updated = updateRes.rows[0];

    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('score-updated', { fixtureId, status, winner_id: winnerId, score_a: updated.score_a, score_b: updated.score_b });
      req.io.to(`tenant-${req.orgId}`).emit('fixture-updated', updated);
    }

    // Invalidate cache if finalized or completed
    try {
      const cacheKeys = await req.redisClient.keys(`leaderboard:${req.orgId}:*`);
      if (cacheKeys.length > 0) {
        await req.redisClient.del(cacheKeys);
      }
    } catch (err) {
      console.error('Redis cache error:', err);
    }

    res.json({ success: true, fixture: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/scores/:id/correct
// Allows an authorized scorekeeper or admin to overwrite an already-recorded result.
router.post('/:id/correct', authMiddleware, requireScorekeeperOrAdmin, async (req, res) => {
  const { score_a, score_b, score_details, winner_id: winnerIdOverride } = req.body;
  const fixtureId = req.params.id;

  if ((score_a === undefined || score_b === undefined) && !score_details) {
    return res.status(400).json({ error: 'Both score_a and score_b (or score_details) are required' });
  }

  try {
    // Get fixture details with team names and sport scoring rules
    const fixtureRes = await query(`
      SELECT f.*, ta.name as team_a_name, tb.name as team_b_name, o.slug as org_slug,
             s.name as sport_name, s.scoring_system, s.scoring_rules
      FROM fixtures f
      LEFT JOIN teams ta ON f.team_a_id = ta.id
      LEFT JOIN teams tb ON f.team_b_id = tb.id
      LEFT JOIN sports s ON f.sport_id = s.id
      LEFT JOIN organizations o ON f.organization_id = o.id
      WHERE f.id = $1 AND f.organization_id = $2
    `, [fixtureId, req.orgId]);
    const fixture = fixtureRes.rows[0];

    if (!fixture) {
      return res.status(404).json({ error: 'Fixture not found' });
    }

    const sportProfile = classifySport(fixture.sport_name, {
      scoring_system: fixture.scoring_system,
      scoring_rules: fixture.scoring_rules
    });

    const normalized = normalizeScoreSubmission({
      scoringSystem: sportProfile.scoring_system,
      scoringRules: sportProfile.scoring_rules,
      scoreA: score_a,
      scoreB: score_b,
      scoreDetails: score_details,
      existingDetails: fixture.score_details,
      teamAId: fixture.team_a_id,
      teamBId: fixture.team_b_id,
      winnerIdOverride,
      isLive: false
    });

    const finalScoreA = normalized.score_a;
    const finalScoreB = normalized.score_b;
    const finalDetails = normalized.score_details;
    const winnerId = normalized.winner_id;
    const status = normalized.status;

    // Update fixture
    await query(`
      UPDATE fixtures 
      SET score_a = $1, score_b = $2, score_details = $3, winner_id = $4, status = $5, submitted_by = $6, submitted_at = NOW(), updated_at = NOW()
      WHERE id = $7
    `, [
      finalScoreA,
      finalScoreB,
      finalDetails ? JSON.stringify(finalDetails) : null,
      winnerId,
      status,
      req.user.name || req.user.email || 'Official',
      fixtureId
    ]);

    // Log the correction in score_logs
    await query(`
      INSERT INTO score_logs (fixture_id, user_id, old_score_a, old_score_b, new_score_a, new_score_b)
      VALUES ($1, $2, $3, $4, $5, $6)
    `, [fixtureId, req.user.id, fixture.score_a, fixture.score_b, finalScoreA, finalScoreB]);

    // Update playoff advancement if applicable (in case winner changed)
    if (fixture.round) {
      const roundName = fixture.round;
      
      const nextMatchRes = await query(`
        SELECT id, notes FROM fixtures
        WHERE sport_id = $1 AND organization_id = $2 AND notes LIKE '%source:%'
      `, [fixture.sport_id, req.orgId]);
      
      for (const nextMatch of nextMatchRes.rows) {
        const notes = nextMatch.notes || '';
        let updated = false;
        let updateField = '';
        
        if (notes.includes(`team_a=${roundName}`)) {
          updateField = 'team_a_id';
          updated = true;
        } else if (notes.includes(`team_b=${roundName}`)) {
          updateField = 'team_b_id';
          updated = true;
        }
        
        if (updated) {
          // If winnerId changed, update the slot. If winnerId is null (draw), set slot to null
          await query(`
            UPDATE fixtures
            SET ${updateField} = $1, updated_at = NOW()
            WHERE id = $2
          `, [winnerId, nextMatch.id]);
          
          if (req.io) {
            req.io.to(`tenant-${req.orgId}`).emit('score-updated', { fixtureId: nextMatch.id, score_a: null, score_b: null, winner_id: null });
          }
        }
      }
    }

    // Broadcast update
    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('score-updated', {
        fixtureId,
        score_a: finalScoreA,
        score_b: finalScoreB,
        score_details: finalDetails,
        winner_id: winnerId,
        status
      });
      req.io.to(`tenant-${req.orgId}`).emit('fixture-updated', {
        id: fixtureId,
        score_a: finalScoreA,
        score_b: finalScoreB,
        score_details: finalDetails,
        status,
        winner_id: winnerId
      });
    }

    // Invalidate standings cache on write
    try {
      const cacheKeys = await req.redisClient.keys(`leaderboard:${req.orgId}:*`);
      if (cacheKeys.length > 0) {
        await req.redisClient.del(cacheKeys);
        console.log(`[Cache Invalidation] Cleared ${cacheKeys.length} keys for tenant ${req.orgId}`);
      }
    } catch (err) {
      console.error('Redis cache invalidation error:', err);
    }

    // Dispatch push notifications to followers
    notifyScoreUpdate({
      orgId: req.orgId,
      orgSlug: fixture.org_slug || req.orgSlug,
      fixture,
      oldScoreA: fixture.score_a,
      oldScoreB: fixture.score_b,
      newScoreA: finalScoreA,
      newScoreB: finalScoreB,
      scoreSummary: normalized.summary,
      status
    }).catch(err => console.error('[Push Service] Score notification error:', err));

    checkAndNotifyLeaderChange({
      orgId: req.orgId,
      orgSlug: fixture.org_slug || req.orgSlug
    }).catch(err => console.error('[Push Service] Leader check error:', err));

    res.json({
      success: true,
      fixtureId,
      score_a: finalScoreA,
      score_b: finalScoreB,
      score_details: finalDetails,
      winner_id: winnerId,
      status
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/scores/logs (Protected: Scorekeeper audit trail)
router.get('/logs', authMiddleware, async (req, res) => {
  try {
    const logsRes = await query(`
      SELECT sl.id, sl.fixture_id, sl.old_score_a, sl.old_score_b, sl.new_score_a, sl.new_score_b, sl.changed_at,
             COALESCE(u.name, 'System') as changed_by_name, 
             COALESCE(u.email, 'system@kalife.local') as changed_by_email,
             s.name as sport_name, v.name as venue_name, f.round,
             ta.name as team_a_name, tb.name as team_b_name
      FROM score_logs sl
      JOIN fixtures f ON sl.fixture_id = f.id
      JOIN sports s ON f.sport_id = s.id
      LEFT JOIN venues v ON f.venue_id = v.id
      JOIN teams ta ON f.team_a_id = ta.id
      JOIN teams tb ON f.team_b_id = tb.id
      LEFT JOIN users u ON sl.user_id = u.id
      WHERE f.organization_id = $1
      ORDER BY sl.changed_at DESC
      LIMIT 500
    `, [req.orgId]);
    res.json(logsRes.rows);
  } catch (err) {
    console.error('Error fetching score logs:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
