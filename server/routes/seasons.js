import { Router } from 'express';
import { query } from '../db.js';
import { authMiddleware, requireAdmin } from '../middleware/auth.js';
import {
  ensureCurrentSeason,
  buildSeasonSnapshot,
  syncSchoolRecordsFromAthletics,
  archiveAndRolloverSeason
} from '../lib/season-service.js';

const router = Router();

// GET /api/seasons
// List all seasons (current + archived) and off-season archive_mode status for the active workspace
router.get('/', async (req, res) => {
  try {
    await ensureCurrentSeason(req.orgId);

    const [seasonsRes, orgRes] = await Promise.all([
      query(
        `SELECT s.*,
          (SELECT COUNT(*)::int FROM fixtures f WHERE f.season_id = s.id) AS fixtures_count,
          (SELECT COUNT(*)::int FROM athletics_events ae WHERE ae.season_id = s.id) AS athletics_count
         FROM seasons s
         WHERE s.organization_id = $1
         ORDER BY s.is_current DESC, s.year DESC, s.created_at DESC`,
        [req.orgId]
      ),
      query('SELECT archive_mode, event_title, name FROM organizations WHERE id = $1', [req.orgId])
    ]);

    const currentSeason = seasonsRes.rows.find((s) => s.is_current) || seasonsRes.rows[0] || null;
    const liveSnapshot = currentSeason ? await buildSeasonSnapshot(req.orgId, currentSeason.id) : null;

    res.json({
      archive_mode: Boolean(orgRes.rows[0]?.archive_mode),
      event_title: orgRes.rows[0]?.event_title || '',
      school_name: orgRes.rows[0]?.name || '',
      current_season: currentSeason,
      live_snapshot: liveSnapshot,
      seasons: seasonsRes.rows
    });
  } catch (err) {
    console.error('Error fetching seasons:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/seasons/records/all
// List all school records / Hall of Fame for this workspace
router.get('/records/all', async (req, res) => {
  try {
    const { sport, category, includeBroken } = req.query;
    const params = [req.orgId];
    let sql = `SELECT * FROM school_records WHERE organization_id = $1`;

    if (includeBroken !== 'true') {
      sql += ` AND is_active = TRUE`;
    }
    if (sport && sport !== 'all') {
      params.push(sport);
      sql += ` AND LOWER(sport_name) = LOWER($${params.length})`;
    }
    if (category && category !== 'all') {
      params.push(category);
      sql += ` AND LOWER(COALESCE(category, 'Open')) = LOWER($${params.length})`;
    }

    sql += ` ORDER BY is_active DESC, sport_name ASC, event_name ASC, achieved_at DESC`;
    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching school records:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/seasons/records
// Manually create a school record (Admin or Superadmin)
router.post('/records', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const {
      sport_name,
      event_name,
      category = 'Open',
      record_type = 'time',
      record_value,
      numeric_value,
      holder_name,
      team_name = '',
      team_code = '',
      achieved_at,
      season_name,
      notes = ''
    } = req.body;

    if (!sport_name || !event_name || !record_value || !holder_name) {
      return res.status(400).json({ error: 'Sport, event name, record value, and holder name are required.' });
    }

    const currentSeason = await ensureCurrentSeason(req.orgId);
    const parsedNum = numeric_value !== undefined && numeric_value !== '' && numeric_value !== null
      ? Number(numeric_value)
      : null;

    // If numeric_value is provided and breaks an existing active record for same sport/event/category, supersede it
    if (parsedNum !== null && !isNaN(parsedNum) && ['time', 'distance', 'points'].includes(record_type)) {
      const existing = await query(
        `SELECT id, numeric_value FROM school_records
         WHERE organization_id = $1 AND LOWER(sport_name) = LOWER($2)
           AND LOWER(event_name) = LOWER($3) AND LOWER(COALESCE(category, 'Open')) = LOWER($4)
           AND record_type = $5 AND is_active = TRUE
         ORDER BY id DESC LIMIT 1`,
        [req.orgId, sport_name, event_name, category, record_type]
      );
      if (existing.rows.length > 0 && existing.rows[0].numeric_value !== null) {
        const prev = Number(existing.rows[0].numeric_value);
        const breaks = record_type === 'time' ? parsedNum < prev : parsedNum > prev;
        if (breaks) {
          await query('UPDATE school_records SET is_active = FALSE WHERE id = $1', [existing.rows[0].id]);
        }
      }
    }

    const inserted = await query(
      `INSERT INTO school_records (
        organization_id, season_id, sport_name, event_name, category,
        record_type, record_value, numeric_value, holder_name,
        team_name, team_code, achieved_at, season_name, is_active, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12::date, CURRENT_DATE), $13, TRUE, $14)
      RETURNING *`,
      [
        req.orgId,
        currentSeason.id,
        sport_name.trim(),
        event_name.trim(),
        category.trim() || 'Open',
        record_type,
        String(record_value).trim(),
        parsedNum,
        holder_name.trim(),
        team_name.trim(),
        team_code.trim(),
        achieved_at || null,
        season_name || currentSeason.name,
        notes.trim()
      ]
    );

    res.status(201).json(inserted.rows[0]);
  } catch (err) {
    console.error('Error creating school record:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/seasons/records/sync
// Scan current athletics & aquatics results and automatically record any new or broken school records
router.post('/records/sync', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const currentSeason = await ensureCurrentSeason(req.orgId);
    const summary = await syncSchoolRecordsFromAthletics(req.orgId, currentSeason.id, currentSeason.name);
    res.json({
      message: `Synced records: ${summary.newRecordsCount} new, ${summary.brokenRecordsCount} broken.`,
      ...summary
    });
  } catch (err) {
    console.error('Error syncing school records:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/seasons/records/:recordId
router.delete('/records/:recordId', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const delRes = await query(
      'DELETE FROM school_records WHERE id = $1 AND organization_id = $2 RETURNING id',
      [req.params.recordId, req.orgId]
    );
    if (delRes.rows.length === 0) {
      return res.status(404).json({ error: 'School record not found' });
    }
    res.json({ message: 'School record deleted', id: delRes.rows[0].id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/seasons/archive-mode
// Toggle Off-Season Archive (Hibernation) Mode on/off
router.patch('/archive-mode', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const { archive_mode } = req.body;
    const isArchived = Boolean(archive_mode);

    await query(
      `UPDATE organizations
       SET archive_mode = $1,
           crm_stage = CASE WHEN $1 = TRUE THEN 'off_season' WHEN crm_stage = 'off_season' THEN 'active_client' ELSE crm_stage END
       WHERE id = $2`,
      [isArchived, req.orgId]
    );

    res.json({
      archive_mode: isArchived,
      message: isArchived
        ? 'Off-Season Archive Mode enabled (workspace is now read-only for spectators & historical browsing).'
        : 'Off-Season Archive Mode disabled (workspace is active for edits).'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/seasons/rollover
// Archive current season (with immutable snapshot + optional record extraction) and start a fresh season
router.post('/rollover', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const {
      new_season_name,
      new_year,
      new_term = 'Term 1',
      new_event_title,
      extract_records = true,
      record_champion = true,
      notes = ''
    } = req.body;

    if (!new_season_name || !new_season_name.trim()) {
      return res.status(400).json({ error: 'New season name is required (e.g., "Term 1 2027").' });
    }

    const result = await archiveAndRolloverSeason({
      organizationId: req.orgId,
      newSeasonName: new_season_name,
      newYear: new_year,
      newTerm: new_term,
      newEventTitle: new_event_title,
      extractRecords: extract_records,
      recordChampion: record_champion,
      notes,
      userId: req.user?.id || null
    });

    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('season-rollover', {
        archived_season_id: result.archived_season.id,
        new_season: result.new_season
      });
    }

    res.json({
      message: `Season archived and rolled over to "${result.new_season.name}" successfully!`,
      ...result
    });
  } catch (err) {
    console.error('Error rolling over season:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/seasons/:id
// Get full archived/active season details including snapshot and archived fixtures
router.get('/:id', async (req, res) => {
  try {
    const seasonRes = await query(
      'SELECT * FROM seasons WHERE id = $1 AND organization_id = $2',
      [req.params.id, req.orgId]
    );
    if (seasonRes.rows.length === 0) {
      return res.status(404).json({ error: 'Season not found' });
    }

    const season = seasonRes.rows[0];
    const snapshot = season.status === 'archived' && season.summary_snapshot && Object.keys(season.summary_snapshot).length > 0
      ? season.summary_snapshot
      : await buildSeasonSnapshot(req.orgId, season.id);

    const fixturesRes = await query(
      `SELECT f.id, f.round, f.scheduled_at, f.score_a, f.score_b, f.status,
              s.name AS sport_name, v.name AS venue_name,
              ta.name AS team_a_name, ta.code AS team_a_code,
              tb.name AS team_b_name, tb.code AS team_b_code
       FROM fixtures f
       LEFT JOIN sports s ON f.sport_id = s.id
       LEFT JOIN venues v ON f.venue_id = v.id
       LEFT JOIN teams ta ON f.team_a_id = ta.id
       LEFT JOIN teams tb ON f.team_b_id = tb.id
       WHERE f.organization_id = $1 AND f.season_id = $2
       ORDER BY f.scheduled_at ASC, f.id ASC
       LIMIT 200`,
      [req.orgId, season.id]
    );

    const recordsRes = await query(
      `SELECT * FROM school_records WHERE organization_id = $1 AND season_id = $2 ORDER BY created_at DESC`,
      [req.orgId, season.id]
    );

    res.json({
      season,
      snapshot,
      fixtures: fixturesRes.rows,
      records: recordsRes.rows
    });
  } catch (err) {
    console.error('Error fetching season detail:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
