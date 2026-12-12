import { Router } from 'express';
import { query } from '../db.js';
import { classifySport } from '../lib/sportClassifier.js';
import { calculateStandings } from '../lib/scoringEngine.js';
import { getPlatformPricing } from '../lib/pricing-helper.js';

const router = Router();

function enrichSportRow(row) {
  if (!row) return row;
  const detected = classifySport(row.name, row);
  return {
    ...row,
    scoring_type: (!row.scoring_type || row.scoring_type === 'points') && detected.scoring_type === 'placement'
      ? 'placement'
      : row.scoring_type,
    scoring_system: (!row.scoring_system || row.scoring_system === 'standard_points')
      ? detected.scoring_system
      : row.scoring_system,
    scoring_rules: { ...(detected.scoring_rules || {}), ...(row.scoring_rules || {}) }
  };
}

function enrichFixtureRow(row) {
  if (!row) return row;
  const detected = classifySport(row.sport_name, {
    scoring_type: row.scoring_type,
    scoring_system: row.scoring_system,
    scoring_rules: row.scoring_rules
  });
  if (!row.scoring_system || row.scoring_system === 'standard_points') {
    row.scoring_system = detected.scoring_system;
    row.scoring_rules = { ...(detected.scoring_rules || {}), ...(row.scoring_rules || {}) };
  } else {
    row.scoring_rules = { ...(detected.scoring_rules || {}), ...(row.scoring_rules || {}) };
  }
  return row;
}

// Force no-cache headers for all public spectator routes so mobile devices never cache stale event data
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.set('Surrogate-Control', 'no-store');
  next();
});

// GET /api/public/pricing (Fixed Per-Term & Annual pricing + single demo workspace slug)
router.get('/pricing', async (req, res) => {
  try {
    const pricing = await getPlatformPricing();
    res.json(pricing);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/public/events/:eventSlug
// Returns basic event info: event title, school/tenant name, creation date, and houses/teams.
router.get('/events/:eventSlug', async (req, res) => {
  try {
    const { eventSlug } = req.params;
    const orgRes = await query(
      'SELECT id, name, event_title, created_at FROM organizations WHERE slug = $1',
      [eventSlug]
    );
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const org = orgRes.rows[0];

    const teamsRes = await query(
      'SELECT id, code, name, color, logo_url FROM teams WHERE organization_id = $1 ORDER BY name ASC',
      [org.id]
    );

    const sportsRes = await query(
      'SELECT id, name, scoring_type, scoring_system, scoring_rules, win_points, draw_points FROM sports WHERE organization_id = $1 ORDER BY name ASC',
      [org.id]
    );

    res.json({
      id: org.id,
      slug: eventSlug,
      name: org.event_title,
      school_name: org.name,
      created_at: org.created_at,
      teams: teamsRes.rows,
      sports: sportsRes.rows.map(enrichSportRow)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/public/events/:eventSlug/fixtures
// Returns fixture schedules for points-based and placement-based sports.
router.get('/events/:eventSlug/fixtures', async (req, res) => {
  try {
    const { eventSlug } = req.params;
    const { status, sport, team } = req.query;

    const orgRes = await query('SELECT id FROM organizations WHERE slug = $1', [eventSlug]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const orgId = orgRes.rows[0].id;

    let isPlacementSport = false;
    if (sport) {
      const spRes = await query('SELECT scoring_type FROM sports WHERE name = $1 AND organization_id = $2', [sport, orgId]);
      if (spRes.rows.length > 0 && spRes.rows[0].scoring_type === 'placement') {
        isPlacementSport = true;
      }
    }
    const isAllSports = !sport;

    let sqlParts = [];

    // 1. Build Fixtures Query (for points-based sports)
    if (isAllSports || (!isPlacementSport && sport)) {
      let fixturesSql = `
        SELECT f.id, f.sport_id, f.venue_id, f.scheduled_at, f.duration_minutes, f.status,
          f.round, f.team_a_id, f.team_b_id, f.score_a, f.score_b, f.score_details, f.winner_id, f.notes,
          a.name as team_a_name, a.code as team_a_code, a.color as team_a_color, a.logo_url as team_a_logo,
          b.name as team_b_name, b.code as team_b_code, b.color as team_b_color, b.logo_url as team_b_logo,
          v.name as venue_name, s.name as sport_name, s.scoring_type as scoring_type,
          s.scoring_system, s.scoring_rules, s.win_points, s.draw_points
        FROM fixtures f
        JOIN teams a ON f.team_a_id = a.id
        JOIN teams b ON f.team_b_id = b.id
        JOIN venues v ON f.venue_id = v.id
        JOIN sports s ON f.sport_id = s.id
        WHERE f.organization_id = $1 AND COALESCE(f.is_archived, FALSE) = FALSE
      `;
      const fParams = [orgId];
      let fIdx = 2;
      if (status) { fixturesSql += ` AND f.status = $${fIdx++}`; fParams.push(status); }
      if (sport) { fixturesSql += ` AND s.name = $${fIdx++}`; fParams.push(sport); }
      if (team) { fixturesSql += ` AND (a.code = $${fIdx} OR b.code = $${fIdx})`; fParams.push(team); }
      sqlParts.push({ sql: fixturesSql, params: fParams });
    }

    // 2. Build Athletics Events Query (for placement-based sports)
    if (isAllSports || isPlacementSport) {
      let athleticsSql = `
        SELECT 
          ae.id,
          ae.sport_id,
          ae.venue_id,
          ae.scheduled_at,
          ae.duration_minutes,
          ae.status,
          ae.category as round,
          ae.name as event_name,
          ae.category as event_category,
          NULL as score_a,
          NULL as score_b,
          NULL as winner_id,
          NULL as notes,
          CASE
            WHEN ae.category IS NOT NULL AND ae.category <> '' THEN ae.name || ' (' || ae.category || ')'
            ELSE ae.name
          END as team_a_name,
          NULL as team_a_code,
          NULL as team_a_color,
          NULL as team_a_logo,
          (
            SELECT string_agg(
              CASE ar.placement
                WHEN 1 THEN '1st: '
                WHEN 2 THEN '2nd: '
                WHEN 3 THEN '3rd: '
                ELSE ar.placement || 'th: '
              END || COALESCE(t.name, t.code),
              '  |  ' ORDER BY ar.placement ASC, t.name ASC
            )
            FROM athletics_results ar
            JOIN teams t ON ar.team_id = t.id
            WHERE ar.event_id = ae.id
              AND (ar.status IS NULL OR UPPER(ar.status) = 'OK')
              AND ar.placement <= 3
          ) as team_b_name,
          (
            SELECT COALESCE(
              json_agg(
                json_build_object(
                  'placement', ar.placement,
                  'tied', COALESCE(ar.tied, false),
                  'team_code', t.code,
                  'team_name', t.name,
                  'athlete_name', ar.athlete_name,
                  'points', ar.points,
                  'time_ms', ar.time_ms,
                  'distance_m', ar.distance_m
                ) ORDER BY ar.placement ASC, t.name ASC
              ),
              '[]'::json
            )
            FROM athletics_results ar
            JOIN teams t ON ar.team_id = t.id
            WHERE ar.event_id = ae.id
              AND (ar.status IS NULL OR UPPER(ar.status) = 'OK')
              AND ar.placement IS NOT NULL
          ) as podium_results,
          NULL as team_b_code,
          NULL as team_b_color,
          NULL as team_b_logo,
          v.name as venue_name,
          s.name as sport_name,
          s.scoring_type as scoring_type
        FROM athletics_events ae
        LEFT JOIN venues v ON ae.venue_id = v.id
        JOIN sports s ON ae.sport_id = s.id
        WHERE ae.organization_id = $1 AND COALESCE(ae.is_archived, FALSE) = FALSE
      `;
      const aParams = [orgId];
      let aIdx = 2;
      if (status) {
        if (status === 'completed') {
          athleticsSql += ` AND ae.status = 'completed'`;
        } else if (status === 'upcoming') {
          athleticsSql += ` AND ae.status = 'upcoming'`;
        } else {
          athleticsSql += ` AND ae.status = $${aIdx++}`;
          aParams.push(status);
        }
      }
      if (sport) {
        athleticsSql += ` AND s.name = $${aIdx++}`;
        aParams.push(sport);
      }
      if (team) {
        athleticsSql += ` AND EXISTS (
          SELECT 1 FROM athletics_results ar
          JOIN teams t2 ON ar.team_id = t2.id
          WHERE ar.event_id = ae.id AND t2.code = $${aIdx++}
        )`;
        aParams.push(team);
      }
      sqlParts.push({ sql: athleticsSql, params: aParams });
    }

    const statusRank = { live: 1, in_progress: 1, upcoming: 2, completed: 3, draw: 3, cancelled: 4 };
    let finalRows = [];
    if (sqlParts.length === 1) {
      const orderSql = isPlacementSport
        ? `
          ORDER BY 
            CASE WHEN status IN ('live', 'in_progress') THEN 1 ELSE 2 END ASC,
            scheduled_at ASC NULLS LAST,
            id ASC
        `
        : `
          ORDER BY 
            CASE 
              WHEN status IN ('live', 'in_progress') THEN 1
              WHEN status = 'upcoming' THEN 2
              WHEN status IN ('completed', 'draw') THEN 3
              ELSE 4
            END ASC, 
            scheduled_at ASC
        `;
      const queryRes = await query(sqlParts[0].sql + orderSql, sqlParts[0].params);
      finalRows = queryRes.rows;
    } else {
      const resFixtures = await query(sqlParts[0].sql, sqlParts[0].params);
      const resAthletics = await query(sqlParts[1].sql, sqlParts[1].params);
      finalRows = [...resFixtures.rows, ...resAthletics.rows];
      const allArePlacement = resFixtures.rows.length === 0 && resAthletics.rows.length > 0;
      if (allArePlacement) {
        finalRows.sort((a, b) => {
          const liveA = (a.status === 'live' || a.status === 'in_progress') ? 1 : 2;
          const liveB = (b.status === 'live' || b.status === 'in_progress') ? 1 : 2;
          if (liveA !== liveB) return liveA - liveB;
          const tA = a.scheduled_at ? new Date(a.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER;
          const tB = b.scheduled_at ? new Date(b.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER;
          if (tA !== tB) return tA - tB;
          return Number(a.id || 0) - Number(b.id || 0);
        });
      } else {
        finalRows.sort((a, b) => {
          const rankA = statusRank[a.status] || 99;
          const rankB = statusRank[b.status] || 99;
          if (rankA !== rankB) {
            return rankA - rankB;
          }
          return new Date(a.scheduled_at) - new Date(b.scheduled_at);
        });
      }
    }

    res.json(finalRows.map(enrichFixtureRow));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/public/events/:eventSlug/standings
// Returns aggregate overall championship standings, or sport standings if ?sport= parameter is defined.
router.get('/events/:eventSlug/standings', async (req, res) => {
  try {
    const { eventSlug } = req.params;
    const { sport, eventId } = req.query;

    const orgRes = await query('SELECT id FROM organizations WHERE slug = $1', [eventSlug]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const orgId = orgRes.rows[0].id;

    // 1. If a sport-specific filter is requested (and it is not 'overall' or 'championship'), resolve it
    if (sport && sport !== 'championship' && sport !== 'overall') {
      const cacheKey = `leaderboard:${orgId}:${sport.toLowerCase()}:${eventId || 'all'}`;
      try {
        const cached = await req.redisClient.get(cacheKey);
        if (cached) {
          return res.json(JSON.parse(cached));
        }
      } catch (err) {
        console.error('Redis cache get error:', err);
      }

      const sportRes = await query('SELECT * FROM sports WHERE name = $1 AND organization_id = $2', [sport, orgId]);
      const sportRow = sportRes.rows[0];
      if (!sportRow) return res.status(404).json({ error: 'Sport not found' });

      let standings = [];

      if (sportRow.scoring_type === 'placement') {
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
          `, [sportRow.id, orgId, Number(eventId)]);

          standings = currentRes.rows.map(row => ({
            ...row,
            trend: 'same',
            rank_diff: 0,
            event_breakdown: []
          }));
        } else {
          // Current Placements Standings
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
          `, [sportRow.id, orgId]);

          const currentRows = currentRes.rows;

          // Previous Placements Standings
          const latestEventRes = await query(`
            SELECT id FROM athletics_events 
            WHERE sport_id = $1 AND organization_id = $2 AND status = 'completed'
            ORDER BY created_at DESC, id DESC LIMIT 1
          `, [sportRow.id, orgId]);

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
            `, [sportRow.id, orgId, latestEventId]);
            previousRows = prevRes.rows;
          } else {
            previousRows = currentRows;
          }

          // Fetch event breakdowns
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
          `, [sportRow.id, orgId]);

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

          standings = currentRows.map((row, idx) => {
            const currentRank = idx + 1;
            const prevRank = prevRankMap[row.code] || currentRank;
            const rankDiff = prevRank - currentRank;
            let trend = 'same';
            if (rankDiff > 0) trend = 'up';
            if (rankDiff < 0) trend = 'down';

            return {
              ...row,
              trend,
              rank_diff: rankDiff,
              event_breakdown: breakdownMap[row.id] || []
            };
          });
        }
      } else {
        // scoring_type = 'points' — check if advanced scoring system (Tennis sets_games, Cricket cricket_runs, Rugby bonus_points)
        const resolvedSport = enrichSportRow(sportRow);
        if (resolvedSport.scoring_system && resolvedSport.scoring_system !== 'standard_points') {
          const teamsRes = await query('SELECT id, code, name, color, logo_url FROM teams WHERE organization_id = $1', [orgId]);
          const fixturesRes = await query(`
            SELECT id, team_a_id, team_b_id, score_a, score_b, score_details, status, winner_id, updated_at
            FROM fixtures
            WHERE sport_id = $1 AND organization_id = $2 AND status IN ('completed', 'draw')
          `, [sportRow.id, orgId]);

          const currentStandings = calculateStandings({
            teams: teamsRes.rows,
            fixtures: fixturesRes.rows,
            sport: resolvedSport
          });

          const latestFixtureRes = await query(`
            SELECT id FROM fixtures
            WHERE sport_id = $1 AND status IN ('completed', 'draw') AND organization_id = $2
            ORDER BY updated_at DESC, id DESC LIMIT 1
          `, [sportRow.id, orgId]);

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

          standings = currentStandings.map((row, idx) => {
            const currentRank = idx + 1;
            const prevRank = prevRankMap[row.code] || currentRank;
            const rankDiff = prevRank - currentRank;
            let trend = 'same';
            if (rankDiff > 0) trend = 'up';
            if (rankDiff < 0) trend = 'down';

            return {
              ...row,
              trend,
              rank_diff: rankDiff,
              event_breakdown: []
            };
          });
        } else {
          // standard_points
          const currentRes = await query(`
            SELECT 
              t.id, t.code, t.name, t.color, t.logo_url,
              COUNT(f.id)::int as played,
              SUM(CASE WHEN f.winner_id = t.id THEN 1 ELSE 0 END)::int as won,
              SUM(CASE WHEN f.status = 'draw' THEN 1 ELSE 0 END)::int as drawn,
              SUM(CASE WHEN f.status = 'completed' AND f.winner_id != t.id AND f.winner_id IS NOT NULL THEN 1 ELSE 0 END)::int as lost,
              SUM(CASE WHEN f.team_a_id = t.id THEN COALESCE(f.score_a, 0) ELSE COALESCE(f.score_b, 0) END)::int as pf,
              SUM(CASE WHEN f.team_a_id = t.id THEN COALESCE(f.score_b, 0) ELSE COALESCE(f.score_a, 0) END)::int as pa,
              SUM(CASE WHEN f.winner_id = t.id THEN s.win_points WHEN f.status = 'draw' THEN s.draw_points ELSE 0 END)::int as points
            FROM teams t
            LEFT JOIN fixtures f ON t.id IN (f.team_a_id, f.team_b_id) AND f.sport_id = $1 AND f.status IN ('completed', 'draw') AND f.organization_id = $2
            LEFT JOIN sports s ON f.sport_id = s.id
            WHERE t.organization_id = $2
            GROUP BY t.id, t.code, t.name, t.color, t.logo_url
            ORDER BY points DESC, won DESC, (SUM(CASE WHEN f.team_a_id = t.id THEN COALESCE(f.score_a, 0) ELSE COALESCE(f.score_b, 0) END) - SUM(CASE WHEN f.team_a_id = t.id THEN COALESCE(f.score_b, 0) ELSE COALESCE(f.score_a, 0) END)) DESC, t.code ASC
          `, [sportRow.id, orgId]);

          const currentRows = currentRes.rows;

          // Fetch latest completed fixture
          const latestFixtureRes = await query(`
            SELECT id FROM fixtures 
            WHERE sport_id = $1 AND status IN ('completed', 'draw') AND organization_id = $2
            ORDER BY updated_at DESC, id DESC LIMIT 1
          `, [sportRow.id, orgId]);

          let previousRows = [];
          if (latestFixtureRes.rows.length > 0) {
            const latestFixtureId = latestFixtureRes.rows[0].id;
            const prevRes = await query(`
              SELECT 
                t.code,
                SUM(CASE WHEN f.winner_id = t.id THEN s.win_points WHEN f.status = 'draw' THEN s.draw_points ELSE 0 END)::int as points,
                SUM(CASE WHEN f.winner_id = t.id THEN 1 ELSE 0 END)::int as won
              FROM teams t
              LEFT JOIN fixtures f ON t.id IN (f.team_a_id, f.team_b_id) AND f.sport_id = $1 AND f.status IN ('completed', 'draw') AND f.id != $3 AND f.organization_id = $2
              LEFT JOIN sports s ON f.sport_id = s.id
              WHERE t.organization_id = $2
              GROUP BY t.id, t.code
              ORDER BY points DESC, won DESC, t.code ASC
            `, [sportRow.id, orgId, latestFixtureId]);
            previousRows = prevRes.rows;
          } else {
            previousRows = currentRows;
          }

          const prevRankMap = {};
          previousRows.forEach((row, idx) => {
            prevRankMap[row.code] = idx + 1;
          });

          standings = currentRows.map((row, idx) => {
            const currentRank = idx + 1;
            const prevRank = prevRankMap[row.code] || currentRank;
            const rankDiff = prevRank - currentRank;
            let trend = 'same';
            if (rankDiff > 0) trend = 'up';
            if (rankDiff < 0) trend = 'down';

            return {
              ...row,
              trend,
              rank_diff: rankDiff,
              event_breakdown: []
            };
          });
        }
      }

      try {
        await req.redisClient.set(cacheKey, JSON.stringify(standings), { EX: 3 });
      } catch (err) {
        console.error('Redis cache set error:', err);
      }
      return res.json(standings);
    }

    // 2. Default: Calculate Overall Championship Standings (Log)
    const cacheKey = `leaderboard:${orgId}:championship`;
    try {
      const cached = await req.redisClient.get(cacheKey);
      if (cached) {
        return res.json(JSON.parse(cached));
      }
    } catch (err) {
      console.error('Redis cache get error:', err);
    }

    const sportsRes = await query("SELECT id, name, scoring_type, scoring_system, scoring_rules, win_points, draw_points FROM sports WHERE organization_id = $1", [orgId]);
    const sports = sportsRes.rows;

    const teamPoints = {};
    const teamsRes = await query('SELECT id, code, name, color, logo_url FROM teams WHERE organization_id = $1', [orgId]);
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

    const pointsSettingRes = await query("SELECT value FROM settings WHERE organization_id = $1 AND key = 'points_allocation'", [orgId]);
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
          [sport.id, orgId]
        );
        hasResults = countRes.rows[0].count > 0;
      } else {
        const countRes = await query(
          "SELECT COUNT(*)::int as count FROM athletics_results ar JOIN athletics_events ae ON ar.event_id = ae.id WHERE ae.sport_id = $1 AND ae.organization_id = $2 AND COALESCE(ar.status, 'OK') = 'OK' AND (ar.placement IS NOT NULL OR ar.points > 0)",
          [sport.id, orgId]
        );
        hasResults = countRes.rows[0].count > 0;
      }

      if (!hasResults) continue;

      let standingsRes;
      if (sport.scoring_type !== 'placement') {
        const resolvedSport = enrichSportRow(sport);
        if (resolvedSport.scoring_system && resolvedSport.scoring_system !== 'standard_points') {
          const fxRes = await query(`
            SELECT id, team_a_id, team_b_id, score_a, score_b, score_details, status, winner_id
            FROM fixtures
            WHERE sport_id = $1 AND status IN ('completed', 'draw') AND organization_id = $2
          `, [sport.id, orgId]);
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
          `, [sport.id, orgId]);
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
        `, [sport.id, orgId]);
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

// GET /api/public/events/:eventSlug/latest-result
// Returns the most recently logged heat/placement result for projector or spectator feed
router.get('/events/:eventSlug/latest-result', async (req, res) => {
  try {
    const { eventSlug } = req.params;
    const orgRes = await query('SELECT id FROM organizations WHERE slug = $1', [eventSlug]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const orgId = orgRes.rows[0].id;

    const result = await query(
      "SELECT value FROM settings WHERE organization_id = $1 AND key = 'latest_event_result'",
      [orgId]
    );

    if (result.rows.length === 0 || !result.rows[0].value) {
      return res.json({ latestResult: null });
    }

    let parsed = null;
    try {
      parsed = JSON.parse(result.rows[0].value);
    } catch (err) {
      console.error('Error parsing latest_event_result in public route:', err);
    }

    res.json({ latestResult: parsed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/public/events/:eventSlug/feed
// Returns live spectator feed posts and story highlights
router.get('/events/:eventSlug/feed', async (req, res) => {
  try {
    const { eventSlug } = req.params;
    const orgRes = await query('SELECT id FROM organizations WHERE slug = $1', [eventSlug]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const orgId = orgRes.rows[0].id;

    const postsRes = await query(
      `SELECT p.*, s.name as sport_name, s.scoring_system, s.scoring_rules,
              f.round, f.score_a, f.score_b, f.score_details,
              ta.name as team_a_name, tb.name as team_b_name
       FROM spectator_feed_posts p
       LEFT JOIN sports s ON p.sport_id = s.id
       LEFT JOIN fixtures f ON p.fixture_id = f.id
       LEFT JOIN teams ta ON f.team_a_id = ta.id
       LEFT JOIN teams tb ON f.team_b_id = tb.id
       WHERE p.organization_id = $1
       ORDER BY p.created_at DESC
       LIMIT 50`,
      [orgId]
    );

    const stories = postsRes.rows.filter(p => p.is_story_highlight);
    const feed = postsRes.rows;

    res.json({
      stories,
      feed,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/public/events/:eventSlug/feed/:postId/react
// Increments emoji reaction on a post and broadcasts live update
router.post('/events/:eventSlug/feed/:postId/react', async (req, res) => {
  try {
    const { eventSlug, postId } = req.params;
    const { reaction } = req.body;
    const allowed = ['fire', 'clap', 'cheer', 'trophy'];
    if (!allowed.includes(reaction)) {
      return res.status(400).json({ error: 'Invalid reaction type' });
    }

    const orgRes = await query('SELECT id FROM organizations WHERE slug = $1', [eventSlug]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const orgId = orgRes.rows[0].id;

    const updateRes = await query(
      `UPDATE spectator_feed_posts
       SET reactions = jsonb_set(
         COALESCE(reactions, '{}'::jsonb),
         ARRAY[$1],
         (COALESCE((reactions->>$1)::int, 0) + 1)::text::jsonb
       )
       WHERE id = $2 AND organization_id = $3
       RETURNING id, reactions`,
      [reaction, postId, orgId]
    );

    if (updateRes.rows.length === 0) {
      return res.status(404).json({ error: 'Post not found' });
    }

    const updated = updateRes.rows[0];

    // Broadcast to spectators in the tenant room
    if (req.io) {
      req.io.to(`tenant-${eventSlug}`).emit('spectator-reaction-updated', {
        postId: updated.id,
        reactions: updated.reactions
      });
    }

    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/public/events/:eventSlug/feed/:postId/share
// Increments share counter on a post
router.post('/events/:eventSlug/feed/:postId/share', async (req, res) => {
  try {
    const { eventSlug, postId } = req.params;
    const orgRes = await query('SELECT id FROM organizations WHERE slug = $1', [eventSlug]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const orgId = orgRes.rows[0].id;

    const updateRes = await query(
      `UPDATE spectator_feed_posts
       SET shares_count = COALESCE(shares_count, 0) + 1
       WHERE id = $1 AND organization_id = $2
       RETURNING id, shares_count`,
      [postId, orgId]
    );

    if (updateRes.rows.length === 0) {
      return res.status(404).json({ error: 'Post not found' });
    }

    res.json(updateRes.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/public/events/:eventSlug/spirit-cheers
// Returns live cheer counts per team/house
router.get('/events/:eventSlug/spirit-cheers', async (req, res) => {
  try {
    const { eventSlug } = req.params;
    const orgRes = await query('SELECT id FROM organizations WHERE slug = $1', [eventSlug]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const orgId = orgRes.rows[0].id;

    const cheersRes = await query(
      `SELECT team_identifier, team_name, cheer_count 
       FROM spectator_spirit_cheers 
       WHERE organization_id = $1`,
      [orgId]
    );

    const cheersMap = {};
    let totalCheers = 0;
    cheersRes.rows.forEach(r => {
      const count = parseInt(r.cheer_count, 10) || 0;
      cheersMap[r.team_identifier] = count;
      totalCheers += count;
    });

    res.json({
      cheers: cheersMap,
      totalCheers,
      items: cheersRes.rows
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const MAX_SPIRIT_CHEERS_PER_DEVICE = 5;
const spiritDeviceCheers = new Map(); // `${orgId}:${deviceId}` -> count

// POST /api/public/events/:eventSlug/spirit-cheers
// Increments live cheer count for a team/house (rate-limited per fan device) and broadcasts via socket
router.post('/events/:eventSlug/spirit-cheers', async (req, res) => {
  try {
    const { eventSlug } = req.params;
    const { teamIdentifier, teamName, deviceId } = req.body;
    if (!teamIdentifier) {
      return res.status(400).json({ error: 'teamIdentifier is required' });
    }

    const orgRes = await query('SELECT id FROM organizations WHERE slug = $1', [eventSlug]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const orgId = orgRes.rows[0].id;

    // Enforce max cheers per device per tournament
    const cleanDeviceId = deviceId ? String(deviceId).trim().slice(0, 100) : null;
    if (cleanDeviceId) {
      const deviceKey = `${orgId}:${cleanDeviceId}`;
      const usedCount = spiritDeviceCheers.get(deviceKey) || 0;
      if (usedCount >= MAX_SPIRIT_CHEERS_PER_DEVICE) {
        return res.status(429).json({
          error: `You have reached the maximum of ${MAX_SPIRIT_CHEERS_PER_DEVICE} cheers for this tournament!`,
          limitReached: true
        });
      }
      spiritDeviceCheers.set(deviceKey, usedCount + 1);
    }

    const upsertRes = await query(
      `INSERT INTO spectator_spirit_cheers (organization_id, team_identifier, team_name, cheer_count, updated_at)
       VALUES ($1, $2, $3, 1, NOW())
       ON CONFLICT (organization_id, team_identifier)
       DO UPDATE SET cheer_count = spectator_spirit_cheers.cheer_count + 1, updated_at = NOW()
       RETURNING team_identifier, cheer_count`,
      [orgId, String(teamIdentifier), teamName || 'Team']
    );

    const updated = upsertRes.rows[0];

    // Compute updated total
    const totalRes = await query(
      `SELECT COALESCE(SUM(cheer_count), 0)::int AS total FROM spectator_spirit_cheers WHERE organization_id = $1`,
      [orgId]
    );
    const totalCheers = totalRes.rows[0]?.total || updated.cheer_count;

    if (req.io) {
      req.io.to(`tenant-${eventSlug}`).emit('spirit-cheer-updated', {
        teamIdentifier: updated.team_identifier,
        cheerCount: updated.cheer_count,
        totalCheers
      });
    }

    res.json({
      teamIdentifier: updated.team_identifier,
      cheerCount: updated.cheer_count,
      totalCheers
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/public/events/:eventSlug/sponsors
// Returns active sponsors for the spectator Swipeable Hub
router.get('/events/:eventSlug/sponsors', async (req, res) => {
  try {
    const { eventSlug } = req.params;
    const orgRes = await query('SELECT id FROM organizations WHERE slug = $1', [eventSlug]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const orgId = orgRes.rows[0].id;

    const sponsorsRes = await query(
      `SELECT id, title, tagline, banner_url, logo_url, website_url, sponsor_tier,
              voucher_title, voucher_description, cta_label,
              impressions_count, clicks_count, claims_count
       FROM tv_adverts
       WHERE organization_id = $1 AND is_active = TRUE
       ORDER BY
         CASE sponsor_tier
           WHEN 'title' THEN 1
           WHEN 'gold' THEN 2
           WHEN 'silver' THEN 3
           ELSE 4
         END ASC,
         sort_order ASC, id ASC`,
      [orgId]
    );

    res.json({ sponsors: sponsorsRes.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/public/events/:eventSlug/sponsors/:id/track
// Increments impression, click, or voucher claim telemetry for Sponsor ROI
router.post('/events/:eventSlug/sponsors/:id/track', async (req, res) => {
  try {
    const { eventSlug, id } = req.params;
    const { action } = req.body;
    const columnMap = {
      impression: 'impressions_count',
      click: 'clicks_count',
      claim: 'claims_count'
    };
    const col = columnMap[action];
    if (!col) {
      return res.status(400).json({ error: 'Invalid tracking action' });
    }

    const orgRes = await query('SELECT id FROM organizations WHERE slug = $1', [eventSlug]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Event not found: ${eventSlug}` });
    }
    const orgId = orgRes.rows[0].id;

    const updateRes = await query(
      `UPDATE tv_adverts
       SET ${col} = COALESCE(${col}, 0) + 1
       WHERE id = $1 AND organization_id = $2
       RETURNING id, impressions_count, clicks_count, claims_count`,
      [id, orgId]
    );

    if (updateRes.rows.length === 0) {
      return res.status(404).json({ error: 'Sponsor not found' });
    }

    res.json(updateRes.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
