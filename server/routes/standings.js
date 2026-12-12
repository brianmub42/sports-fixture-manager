import { Router } from 'express';
import { query } from '../db.js';
import { calculateStandings } from '../lib/scoringEngine.js';
import { classifySport } from '../lib/sportClassifier.js';

const router = Router();

// GET /api/standings/events?sport=Athletics
router.get('/events', async (req, res) => {
  try {
    const { sport } = req.query;
    if (!sport) return res.status(400).json({ error: 'Sport parameter is required' });

    const cacheKey = `leaderboard:${req.orgId}:${sport.toLowerCase()}:events`;
    try {
      const cached = await req.redisClient.get(cacheKey);
      if (cached) {
        return res.json(JSON.parse(cached));
      }
    } catch (err) {
      console.error('Redis cache get error:', err);
    }

    const sportRes = await query('SELECT id FROM sports WHERE name = $1 AND organization_id = $2', [sport, req.orgId]);
    const sportRow = sportRes.rows[0];
    if (!sportRow) return res.status(404).json({ error: 'Sport not found' });

    const eventsRes = await query(`
      SELECT id, name, category, status 
      FROM athletics_events 
      WHERE sport_id = $1 AND organization_id = $2 AND status = 'completed' AND COALESCE(is_archived, FALSE) = FALSE
      ORDER BY name ASC
    `, [sportRow.id, req.orgId]);

    const data = eventsRes.rows;

    try {
      await req.redisClient.set(cacheKey, JSON.stringify(data), { EX: 3 });
    } catch (err) {
      console.error('Redis cache set error:', err);
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/standings?sport=Basketball
router.get('/', async (req, res) => {
  try {
    const { sport, eventId } = req.query;
    if (!sport) {
      return res.status(400).json({ error: 'Sport parameter is required' });
    }

    const cacheKey = `leaderboard:${req.orgId}:${sport.toLowerCase()}:${eventId || 'all'}`;
    try {
      const cached = await req.redisClient.get(cacheKey);
      if (cached) {
        return res.json(JSON.parse(cached));
      }
    } catch (err) {
      console.error('Redis cache get error:', err);
    }

    const sportRes = await query('SELECT * FROM sports WHERE name = $1 AND organization_id = $2', [sport, req.orgId]);
    const sportRow = sportRes.rows[0];
    if (!sportRow) return res.status(404).json({ error: 'Sport not found' });

    const placementKeywords = [
      'athletics', 'swimming', 'aquatics', 'track', 'field', 'cross country',
      'gala', 'diving', 'rowing', 'cycling', 'triathlon', 'gymnastics', 'marathon', 'relay'
    ];
    const sportLower = String(sportRow.name || '').toLowerCase();
    let isPlacementSport =
      sportRow.scoring_type === 'placement' ||
      sportRow.scoring_system === 'placement' ||
      placementKeywords.some((k) => sportLower.includes(k));

    if (!isPlacementSport) {
      const evCheck = await query(
        'SELECT 1 FROM athletics_events WHERE sport_id = $1 AND organization_id = $2 LIMIT 1',
        [sportRow.id, req.orgId]
      );
      if (evCheck.rows.length > 0) {
        const fxCheck = await query(
          'SELECT 1 FROM fixtures WHERE sport_id = $1 AND organization_id = $2 LIMIT 1',
          [sportRow.id, req.orgId]
        );
        if (fxCheck.rows.length === 0) isPlacementSport = true;
      }
    }

    if (isPlacementSport) {
      if (eventId && eventId !== 'all') {
        const currentRes = await query(`
          SELECT 
            t.id, t.code, t.name, t.color, t.logo_url,
            COUNT(DISTINCT ar.event_id)::int as played,
            COUNT(DISTINCT ar.event_id)::int as events_entered,
            COALESCE(SUM(CASE WHEN ar.placement = 1 THEN 1 ELSE 0 END), 0)::int as won,
            COALESCE(SUM(CASE WHEN ar.placement = 1 THEN 1 ELSE 0 END), 0)::int as gold,
            COALESCE(SUM(CASE WHEN ar.placement = 2 THEN 1 ELSE 0 END), 0)::int as silver,
            COALESCE(SUM(CASE WHEN ar.placement = 3 THEN 1 ELSE 0 END), 0)::int as bronze,
            COALESCE(SUM(CASE WHEN ar.placement > 3 THEN 1 ELSE 0 END), 0)::int as fourth_plus,
            COALESCE(SUM(CASE WHEN ar.placement IN (1, 2, 3) THEN 1 ELSE 0 END), 0)::int as medals,
            COALESCE(SUM(CASE WHEN ar.placement = 1 THEN ar.points ELSE 0 END), 0)::int as gold_points,
            COALESCE(SUM(CASE WHEN ar.placement = 2 THEN ar.points ELSE 0 END), 0)::int as silver_points,
            COALESCE(SUM(CASE WHEN ar.placement = 3 THEN ar.points ELSE 0 END), 0)::int as bronze_points,
            COALESCE(SUM(CASE WHEN ar.placement IS NULL OR ar.placement > 3 THEN ar.points ELSE 0 END), 0)::int as other_points,
            0 as drawn,
            0 as lost,
            0 as pf,
            0 as pa,
            COALESCE(SUM(ar.points), 0)::int as points
          FROM teams t
          LEFT JOIN (
            SELECT ar.team_id, ar.event_id, ar.placement, ar.points
            FROM athletics_results ar
            JOIN athletics_events ae ON ar.event_id = ae.id
            WHERE ae.sport_id = $1
              AND ae.organization_id = $2
              AND ae.status = 'completed'
              AND ae.id = $3
              AND COALESCE(ar.status, 'OK') = 'OK'
          ) ar ON t.id = ar.team_id
          WHERE t.organization_id = $2
          GROUP BY t.id, t.code, t.name, t.color, t.logo_url
          ORDER BY points DESC, gold DESC, silver DESC, bronze DESC, t.code ASC
        `, [sportRow.id, req.orgId, Number(eventId)]);

        const standings = currentRes.rows.map(row => ({
          ...row,
          scoring_type: 'placement',
          trend: 'same',
          rank_diff: 0,
          event_breakdown: []
        }));
        try {
          await req.redisClient.set(cacheKey, JSON.stringify(standings), { EX: 3 });
        } catch (err) {
          console.error('Redis cache set error:', err);
        }
        return res.json(standings);
      }
      // 1. Current Placements Standings
      const currentRes = await query(`
        SELECT 
          t.id, t.code, t.name, t.color, t.logo_url,
          COUNT(DISTINCT ar.event_id)::int as played,
          COUNT(DISTINCT ar.event_id)::int as events_entered,
          COALESCE(SUM(CASE WHEN ar.placement = 1 THEN 1 ELSE 0 END), 0)::int as won,
          COALESCE(SUM(CASE WHEN ar.placement = 1 THEN 1 ELSE 0 END), 0)::int as gold,
          COALESCE(SUM(CASE WHEN ar.placement = 2 THEN 1 ELSE 0 END), 0)::int as silver,
          COALESCE(SUM(CASE WHEN ar.placement = 3 THEN 1 ELSE 0 END), 0)::int as bronze,
          COALESCE(SUM(CASE WHEN ar.placement > 3 THEN 1 ELSE 0 END), 0)::int as fourth_plus,
          COALESCE(SUM(CASE WHEN ar.placement IN (1, 2, 3) THEN 1 ELSE 0 END), 0)::int as medals,
          COALESCE(SUM(CASE WHEN ar.placement = 1 THEN ar.points ELSE 0 END), 0)::int as gold_points,
          COALESCE(SUM(CASE WHEN ar.placement = 2 THEN ar.points ELSE 0 END), 0)::int as silver_points,
          COALESCE(SUM(CASE WHEN ar.placement = 3 THEN ar.points ELSE 0 END), 0)::int as bronze_points,
          COALESCE(SUM(CASE WHEN ar.placement IS NULL OR ar.placement > 3 THEN ar.points ELSE 0 END), 0)::int as other_points,
          0 as drawn,
          0 as lost,
          0 as pf,
          0 as pa,
          COALESCE(SUM(ar.points), 0)::int as points
        FROM teams t
        LEFT JOIN (
          SELECT ar.team_id, ar.event_id, ar.placement, ar.points
          FROM athletics_results ar
          JOIN athletics_events ae ON ar.event_id = ae.id
          WHERE ae.sport_id = $1
            AND ae.organization_id = $2
            AND ae.status = 'completed'
            AND COALESCE(ar.status, 'OK') = 'OK'
        ) ar ON t.id = ar.team_id
        WHERE t.organization_id = $2
        GROUP BY t.id, t.code, t.name, t.color, t.logo_url
        ORDER BY points DESC, gold DESC, silver DESC, bronze DESC, t.code ASC
      `, [sportRow.id, req.orgId]);

      const currentRows = currentRes.rows;

      // 2. Previous Placements Standings (excluding the latest completed event)
      const latestEventRes = await query(`
        SELECT id FROM athletics_events 
        WHERE sport_id = $1 AND organization_id = $2 AND status = 'completed'
        ORDER BY created_at DESC, id DESC LIMIT 1
      `, [sportRow.id, req.orgId]);

      let previousRows = [];
      if (latestEventRes.rows.length > 0) {
        const latestEventId = latestEventRes.rows[0].id;
        const prevRes = await query(`
          SELECT 
            t.code,
            COALESCE(SUM(ar.points), 0)::int as points,
            COALESCE(SUM(CASE WHEN ar.placement = 1 THEN 1 ELSE 0 END), 0)::int as won,
            COALESCE(SUM(CASE WHEN ar.placement = 1 THEN 1 ELSE 0 END), 0)::int as gold,
            COALESCE(SUM(CASE WHEN ar.placement = 2 THEN 1 ELSE 0 END), 0)::int as silver,
            COALESCE(SUM(CASE WHEN ar.placement = 3 THEN 1 ELSE 0 END), 0)::int as bronze
          FROM teams t
          LEFT JOIN (
            SELECT ar.team_id, ar.placement, ar.points
            FROM athletics_results ar
            JOIN athletics_events ae ON ar.event_id = ae.id
            WHERE ae.sport_id = $1
              AND ae.organization_id = $2
              AND ae.status = 'completed'
              AND ar.event_id != $3
              AND COALESCE(ar.status, 'OK') = 'OK'
          ) ar ON t.id = ar.team_id
          WHERE t.organization_id = $2
          GROUP BY t.id, t.code
          ORDER BY points DESC, gold DESC, silver DESC, bronze DESC, t.code ASC
        `, [sportRow.id, req.orgId, latestEventId]);
        previousRows = prevRes.rows;
      } else {
        previousRows = currentRows;
      }

      // 3. Fetch event breakdowns for placement events
      const breakdownRes = await query(`
        SELECT 
          ar.team_id,
          ae.name as event_name,
          ar.placement,
          ar.points,
          ar.athlete_name
        FROM athletics_results ar
        JOIN athletics_events ae ON ar.event_id = ae.id
        WHERE ae.sport_id = $1 AND ae.organization_id = $2 AND ae.status = 'completed'
        ORDER BY ae.name ASC, ar.placement ASC
      `, [sportRow.id, req.orgId]);

      const breakdownMap = {};
      breakdownRes.rows.forEach(row => {
        if (!breakdownMap[row.team_id]) {
          breakdownMap[row.team_id] = [];
        }
        breakdownMap[row.team_id].push({
          event_name: row.event_name,
          placement: row.placement,
          points: row.points,
          athlete_name: row.athlete_name
        });
      });

      const prevRankMap = {};
      previousRows.forEach((row, idx) => {
        prevRankMap[row.code] = idx + 1;
      });

      const standings = currentRows.map((row, idx) => {
        const currentRank = idx + 1;
        const prevRank = prevRankMap[row.code] || currentRank;
        const rankDiff = prevRank - currentRank;
        let trend = 'same';
        if (rankDiff > 0) trend = 'up';
        if (rankDiff < 0) trend = 'down';

        return {
          ...row,
          scoring_type: 'placement',
          trend,
          rank_diff: rankDiff,
          event_breakdown: breakdownMap[row.id] || []
        };
      });

      try {
        await req.redisClient.set(cacheKey, JSON.stringify(standings), { EX: 3 });
      } catch (err) {
        console.error('Redis cache set error:', err);
      }
      return res.json(standings);
    }

    // Resolve scoring system dynamically so legacy-named Tennis/Cricket/Rugby sports get full paradigm support
    const detectedSport = classifySport(sportRow.name, sportRow);
    const resolvedSport = {
      ...sportRow,
      scoring_system: (!sportRow.scoring_system || sportRow.scoring_system === 'standard_points')
        ? detectedSport.scoring_system
        : sportRow.scoring_system,
      scoring_rules: { ...(detectedSport.scoring_rules || {}), ...(sportRow.scoring_rules || {}) }
    };

    // Advanced Scoring Systems: sets_games (Tennis), bonus_points (Rugby), cricket_runs (Cricket)
    if (resolvedSport.scoring_system && resolvedSport.scoring_system !== 'standard_points') {
      const teamsRes = await query('SELECT id, code, name, color, logo_url FROM teams WHERE organization_id = $1', [req.orgId]);
      const fixturesRes = await query(`
        SELECT id, team_a_id, team_b_id, score_a, score_b, score_details, status, winner_id, updated_at 
        FROM fixtures 
        WHERE sport_id = $1 AND organization_id = $2 AND status IN ('completed', 'draw') AND COALESCE(is_archived, FALSE) = FALSE
      `, [sportRow.id, req.orgId]);

      const currentStandings = calculateStandings({
        teams: teamsRes.rows,
        fixtures: fixturesRes.rows,
        sport: resolvedSport
      });

      // Previous standings calculation for trend
      const latestFixtureRes = await query(`
        SELECT f.id FROM fixtures f
        WHERE f.sport_id = $1 AND f.organization_id = $2 AND f.status IN ('completed', 'draw')
        ORDER BY f.updated_at DESC, f.id DESC LIMIT 1
      `, [sportRow.id, req.orgId]);

      let prevStandings = currentStandings;
      if (latestFixtureRes.rows.length > 0) {
        const latestId = latestFixtureRes.rows[0].id;
        prevStandings = calculateStandings({
          teams: teamsRes.rows,
          fixtures: fixturesRes.rows.filter(f => f.id !== latestId),
          sport: resolvedSport
        });
      }

      const prevRankMap = {};
      prevStandings.forEach((row, idx) => {
        prevRankMap[row.code] = idx + 1;
      });

      const standings = currentStandings.map((row, idx) => {
        const currentRank = idx + 1;
        const prevRank = prevRankMap[row.code] || currentRank;
        const rankDiff = prevRank - currentRank;
        let trend = 'same';
        if (rankDiff > 0) trend = 'up';
        if (rankDiff < 0) trend = 'down';

        return {
          ...row,
          trend,
          rank_diff: rankDiff
        };
      });

      try {
        await req.redisClient.set(cacheKey, JSON.stringify(standings), { EX: 3 });
      } catch (err) {
        console.error('Redis cache set error:', err);
      }
      return res.json(standings);
    }

    // scoring_type = 'points' (standard_points: Soccer, Basketball, etc.)
    // 1. Current Points Standings
    const currentRes = await query(`
      SELECT 
        t.id, t.code, t.name, t.color, t.logo_url,
        COUNT(f.id)::int as played,
        SUM(CASE WHEN f.winner_id = t.id THEN 1 ELSE 0 END)::int as won,
        SUM(CASE WHEN f.status = 'draw' THEN 1 ELSE 0 END)::int as drawn,
        SUM(CASE WHEN f.winner_id IS NOT NULL AND f.winner_id != t.id THEN 1 ELSE 0 END)::int as lost,
        COALESCE(SUM(CASE WHEN f.team_a_id = t.id THEN f.score_a ELSE f.score_b END), 0)::int as pf,
        COALESCE(SUM(CASE WHEN f.team_a_id = t.id THEN f.score_b ELSE f.score_a END), 0)::int as pa,
        COALESCE(SUM(CASE 
          WHEN f.winner_id = t.id THEN s.win_points 
          WHEN f.status = 'draw' THEN s.draw_points 
          ELSE 0 
        END), 0)::int as points
      FROM teams t
      LEFT JOIN fixtures f ON t.id IN (f.team_a_id, f.team_b_id) AND f.status IN ('completed', 'draw') AND f.organization_id = $1 AND f.sport_id = $2
      LEFT JOIN sports s ON f.sport_id = s.id
      WHERE t.organization_id = $1
      GROUP BY t.id, t.code, t.name, t.color, t.logo_url
      ORDER BY points DESC, (COALESCE(SUM(CASE WHEN f.team_a_id = t.id THEN f.score_a ELSE f.score_b END), 0) - 
               COALESCE(SUM(CASE WHEN f.team_a_id = t.id THEN f.score_b ELSE f.score_a END), 0)) DESC, t.code ASC
    `, [req.orgId, sportRow.id]);

    const currentRows = currentRes.rows;

    // 2. Previous Points Standings (excluding the latest updated completed fixture)
    const latestFixtureRes = await query(`
      SELECT f.id FROM fixtures f
      WHERE f.sport_id = $1 AND f.organization_id = $2 AND f.status IN ('completed', 'draw')
      ORDER BY f.updated_at DESC, f.id DESC LIMIT 1
    `, [sportRow.id, req.orgId]);

    let previousRows = [];
    if (latestFixtureRes.rows.length > 0) {
      const latestFixtureId = latestFixtureRes.rows[0].id;
      const prevRes = await query(`
        SELECT 
          t.code,
          COALESCE(SUM(CASE 
            WHEN f.winner_id = t.id THEN s.win_points 
            WHEN f.status = 'draw' THEN s.draw_points 
            ELSE 0 
          END), 0)::int as points,
          (COALESCE(SUM(CASE WHEN f.team_a_id = t.id THEN f.score_a ELSE f.score_b END), 0) - 
           COALESCE(SUM(CASE WHEN f.team_a_id = t.id THEN f.score_b ELSE f.score_a END), 0))::int as diff
        FROM teams t
        LEFT JOIN fixtures f ON t.id IN (f.team_a_id, f.team_b_id) AND f.status IN ('completed', 'draw') AND f.organization_id = $2 AND f.id != $3 AND f.sport_id = $1
        LEFT JOIN sports s ON f.sport_id = s.id
        WHERE t.organization_id = $2
        GROUP BY t.id, t.code
        ORDER BY points DESC, diff DESC, t.code ASC
      `, [sportRow.id, req.orgId, latestFixtureId]);
      previousRows = prevRes.rows;
    } else {
      previousRows = currentRows;
    }

    const prevRankMap = {};
    previousRows.forEach((row, idx) => {
      prevRankMap[row.code] = idx + 1;
    });

    const standings = currentRows.map((row, idx) => {
      const currentRank = idx + 1;
      const prevRank = prevRankMap[row.code] || currentRank;
      const rankDiff = prevRank - currentRank;
      let trend = 'same';
      if (rankDiff > 0) trend = 'up';
      if (rankDiff < 0) trend = 'down';

      return {
        ...row,
        trend,
        rank_diff: rankDiff
      };
    });

    try {
      await req.redisClient.set(cacheKey, JSON.stringify(standings), { EX: 3 });
    } catch (err) {
      console.error('Redis cache set error:', err);
    }
    res.json(standings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/standings/log — Overall championship
router.get('/log', async (req, res) => {
  try {
    const cacheKey = `leaderboard:${req.orgId}:championship`;
    try {
      const cached = await req.redisClient.get(cacheKey);
      if (cached) {
        return res.json(JSON.parse(cached));
      }
    } catch (err) {
      console.error('Redis cache get error:', err);
    }
    // Get all sports
    const sportsRes = await query("SELECT id, name, scoring_type, scoring_system, scoring_rules, win_points, draw_points FROM sports WHERE organization_id = $1", [req.orgId]);
    const sports = sportsRes.rows;

    const teamPoints = {};
    const teamsRes = await query('SELECT id, code, name, color, logo_url FROM teams WHERE organization_id = $1', [req.orgId]);
    teamsRes.rows.forEach(t => {
      teamPoints[t.code] = { 
        id: t.id,
        code: t.code, name: t.name, color: t.color, logo_url: t.logo_url,
        sport_points: {},
        total: 0, total_points: 0,
        gold: 0, silver: 0, bronze: 0, fourth_plus: 0, medals: 0,
        gold_points: 0, silver_points: 0, bronze_points: 0, other_points: 0,
        events_entered: 0
      };
      // Initialize zero for all configured sports
      sports.forEach(s => {
        teamPoints[t.code].sport_points[s.id] = 0;
        teamPoints[t.code][s.name] = 0;
      });
      // Backward compatibility for legacy static keys
      ['BB', 'VB', 'SC', 'TW', 'AT', 'NV'].forEach(k => {
        teamPoints[t.code][k] = 0;
      });
    });

    // Retrieve configured points allocation from settings
    const pointsSettingRes = await query("SELECT value FROM settings WHERE organization_id = $1 AND key = 'points_allocation'", [req.orgId]);
    let pointMap = null;
    if (pointsSettingRes.rows.length > 0) {
      try {
        pointMap = JSON.parse(pointsSettingRes.rows[0].value);
      } catch (err) {
        console.error('Error parsing points_allocation setting:', err);
      }
    }

    const defaultPointMap = { 1: 10, 2: 8, 3: 6, 4: 5, 5: 4, 6: 3, 7: 2, 8: 1 };
    const getPointsForPlacement = (placement, map) => {
      const activeMap = map || defaultPointMap;
      if (!activeMap) return 0;
      if (activeMap[placement] !== undefined) return Number(activeMap[placement]);
      if (activeMap[String(placement)] !== undefined) return Number(activeMap[String(placement)]);
      return 0;
    };

    for (const sport of sports) {
      let hasResults = false;
      if (sport.scoring_type !== 'placement') {
        const countRes = await query(
          "SELECT COUNT(*)::int as count FROM fixtures WHERE sport_id = $1 AND status IN ('completed', 'draw') AND organization_id = $2",
          [sport.id, req.orgId]
        );
        hasResults = countRes.rows[0].count > 0;
      } else {
        const countRes = await query(
          "SELECT COUNT(*)::int as count FROM athletics_results ar JOIN athletics_events ae ON ar.event_id = ae.id WHERE ae.sport_id = $1 AND ae.organization_id = $2 AND COALESCE(ar.status, 'OK') = 'OK' AND (ar.placement IS NOT NULL OR ar.points > 0)",
          [sport.id, req.orgId]
        );
        hasResults = countRes.rows[0].count > 0;
      }

      if (!hasResults) {
        continue;
      }

      let standingsRes;
      if (sport.scoring_type !== 'placement') {
        const detectedSport = classifySport(sport.name, sport);
        const resolvedSport = {
          ...sport,
          scoring_system: (!sport.scoring_system || sport.scoring_system === 'standard_points')
            ? detectedSport.scoring_system
            : sport.scoring_system,
          scoring_rules: { ...(detectedSport.scoring_rules || {}), ...(sport.scoring_rules || {}) }
        };

        if (resolvedSport.scoring_system && resolvedSport.scoring_system !== 'standard_points') {
          const fxRes = await query(`
            SELECT id, team_a_id, team_b_id, score_a, score_b, score_details, status, winner_id
            FROM fixtures
            WHERE sport_id = $1 AND status IN ('completed', 'draw') AND organization_id = $2
          `, [sport.id, req.orgId]);
          const computed = calculateStandings({
            teams: teamsRes.rows,
            fixtures: fxRes.rows,
            sport: resolvedSport
          });
          standingsRes = {
            rows: computed.map(r => ({ code: r.code, pts: r.points }))
          };
        } else {
          standingsRes = await query(`
            SELECT t.code,
              COALESCE(SUM(CASE WHEN f.winner_id = t.id THEN s.win_points WHEN f.status = 'draw' THEN s.draw_points ELSE 0 END), 0)::int as pts
            FROM teams t
            LEFT JOIN fixtures f ON t.id IN (f.team_a_id, f.team_b_id) AND f.sport_id = $1 AND f.status IN ('completed', 'draw') AND f.organization_id = $2
            LEFT JOIN sports s ON f.sport_id = s.id
            WHERE t.organization_id = $2
            GROUP BY t.id, t.code
            ORDER BY pts DESC, t.code ASC
          `, [sport.id, req.orgId]);
        }
      } else {
        // Placement-based sport (e.g. Swimming Gala, Athletics, Cross Country)
        standingsRes = await query(`
          SELECT t.code, 
            COUNT(DISTINCT ar.event_id)::int as events_entered,
            COALESCE(SUM(ar.points), 0)::int as pts,
            COALESCE(SUM(CASE WHEN ar.placement = 1 THEN 1 ELSE 0 END), 0)::int as gold,
            COALESCE(SUM(CASE WHEN ar.placement = 2 THEN 1 ELSE 0 END), 0)::int as silver,
            COALESCE(SUM(CASE WHEN ar.placement = 3 THEN 1 ELSE 0 END), 0)::int as bronze,
            COALESCE(SUM(CASE WHEN ar.placement > 3 THEN 1 ELSE 0 END), 0)::int as fourth_plus,
            COALESCE(SUM(CASE WHEN ar.placement = 1 THEN ar.points ELSE 0 END), 0)::int as gold_points,
            COALESCE(SUM(CASE WHEN ar.placement = 2 THEN ar.points ELSE 0 END), 0)::int as silver_points,
            COALESCE(SUM(CASE WHEN ar.placement = 3 THEN ar.points ELSE 0 END), 0)::int as bronze_points,
            COALESCE(SUM(CASE WHEN ar.placement IS NULL OR ar.placement > 3 THEN ar.points ELSE 0 END), 0)::int as other_points
          FROM teams t
          LEFT JOIN (
            SELECT ar.team_id, ar.event_id, ar.points, ar.placement
            FROM athletics_results ar
            JOIN athletics_events ae ON ar.event_id = ae.id
            WHERE ae.sport_id = $1
              AND ae.organization_id = $2
              AND COALESCE(ar.status, 'OK') = 'OK'
          ) ar ON t.id = ar.team_id
          WHERE t.organization_id = $2
          GROUP BY t.id, t.code
          ORDER BY pts DESC, gold DESC, silver DESC, bronze DESC, t.code ASC
        `, [sport.id, req.orgId]);
      }

      const legacyKey = sport.name === 'Basketball' ? 'BB' : 
                        sport.name === 'Volleyball' ? 'VB' : 
                        sport.name === 'Soccer' ? 'SC' : 
                        sport.name === 'Tug of War' ? 'TW' :
                        sport.name === 'Athletics' ? 'AT' :
                        sport.name === 'Novelty' ? 'NV' : null;

      standingsRes.rows.forEach((row, idx) => {
        const rank = idx + 1;
        // In placement sports (Swimming, Athletics, Aquatics) or single-sport meets:
        // award the actual cumulative points accumulated across all heats/events
        const pts = (sport.scoring_type === 'placement' || sports.length === 1)
          ? Number(row.pts)
          : (pointMap ? getPointsForPlacement(rank, pointMap) : (getPointsForPlacement(rank, defaultPointMap) || Number(row.pts)));

        if (teamPoints[row.code]) {
          teamPoints[row.code].sport_points[sport.id] = pts;
          teamPoints[row.code][sport.name] = pts;
          if (legacyKey) teamPoints[row.code][legacyKey] = pts;
          teamPoints[row.code].total += pts;
          teamPoints[row.code].total_points = teamPoints[row.code].total;

          if (sport.scoring_type === 'placement') {
            const g = Number(row.gold) || 0;
            const s = Number(row.silver) || 0;
            const b = Number(row.bronze) || 0;
            const fp = Number(row.fourth_plus) || 0;
            teamPoints[row.code].gold += g;
            teamPoints[row.code].silver += s;
            teamPoints[row.code].bronze += b;
            teamPoints[row.code].fourth_plus += fp;
            teamPoints[row.code].medals += (g + s + b);
            teamPoints[row.code].gold_points += Number(row.gold_points) || 0;
            teamPoints[row.code].silver_points += Number(row.silver_points) || 0;
            teamPoints[row.code].bronze_points += Number(row.bronze_points) || 0;
            teamPoints[row.code].other_points += Number(row.other_points) || 0;
            teamPoints[row.code].events_entered += Number(row.events_entered) || 0;
          } else {
            if (rank === 1) {
              teamPoints[row.code].gold++;
              teamPoints[row.code].gold_points += pts;
              teamPoints[row.code].medals++;
            } else if (rank === 2) {
              teamPoints[row.code].silver++;
              teamPoints[row.code].silver_points += pts;
              teamPoints[row.code].medals++;
            } else if (rank === 3) {
              teamPoints[row.code].bronze++;
              teamPoints[row.code].bronze_points += pts;
              teamPoints[row.code].medals++;
            } else {
              teamPoints[row.code].fourth_plus++;
              teamPoints[row.code].other_points += pts;
            }
          }
        }
      });
    }

    const sorted = Object.values(teamPoints).sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total;
      if (b.gold !== a.gold) return b.gold - a.gold;
      if (b.silver !== a.silver) return b.silver - a.silver;
      return b.medals - a.medals;
    });

    try {
      await req.redisClient.set(cacheKey, JSON.stringify(sorted), { EX: 3 });
    } catch (err) {
      console.error('Redis cache set error:', err);
    }
    res.json(sorted);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
