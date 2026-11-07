import { Router } from 'express';
import { query } from '../db.js';

const router = Router();

// GET /api/analytics
router.get('/', async (req, res) => {
  try {
    const { sport } = req.query;

    const orgSportsRes = await query(
      'SELECT id, name, scoring_type, scoring_system FROM sports WHERE organization_id = $1',
      [req.orgId]
    );
    const orgSports = orgSportsRes.rows;
    const isPlacementSportRow = (s) =>
      s.scoring_type === 'placement' || s.scoring_system === 'placement';

    const hasPlacementSports = orgSports.some(isPlacementSportRow);
    const hasMatchSports = orgSports.some(s => !isPlacementSportRow(s));

    let scoringType = 'points';
    let scoringSystem = 'standard_points';
    let targetSportId = null;
    let reportMode = 'match';

    if (sport && sport !== 'All') {
      const spObj = orgSports.find(s => s.name === sport);
      if (spObj) {
        scoringType = isPlacementSportRow(spObj) ? 'placement' : spObj.scoring_type;
        scoringSystem = spObj.scoring_system || (scoringType === 'placement' ? 'placement' : 'standard_points');
        targetSportId = spObj.id;
        reportMode = scoringType === 'placement' ? 'placement' : 'match';
      }
    } else {
      if (hasPlacementSports && !hasMatchSports) {
        scoringType = 'placement';
        scoringSystem = 'placement';
        reportMode = 'placement';
      } else if (hasPlacementSports && hasMatchSports) {
        reportMode = 'hybrid';
      } else {
        reportMode = 'match';
      }
    }

    let teamMetrics = [];
    let topScorers = [];
    let topIndividualMedalists = [];
    let records = {
      biggestBlowout: null,
      highestScoring: null,
      lowestScoring: null
    };

    // Helper to fetch top individual medalists across placement events
    const fetchTopIndividualMedalists = async (sportIdFilter = null) => {
      const params = [req.orgId];
      let sportClause = '';
      if (sportIdFilter) {
        params.push(sportIdFilter);
        sportClause = 'AND ae.sport_id = $2';
      }
      const medalistsRes = await query(`
        SELECT
          MIN(ar.id) as id,
          MAX(TRIM(ar.athlete_name)) as name,
          t.id as team_id,
          t.name as team_name,
          t.code as team_code,
          t.color as team_color,
          t.logo_url as team_logo,
          SUM(CASE WHEN ar.placement = 1 THEN 1 ELSE 0 END)::int as gold,
          SUM(CASE WHEN ar.placement = 2 THEN 1 ELSE 0 END)::int as silver,
          SUM(CASE WHEN ar.placement = 3 THEN 1 ELSE 0 END)::int as bronze,
          COUNT(*)::int as total_medals,
          COALESCE(SUM(ar.points), 0)::int as total_points
        FROM athletics_results ar
        JOIN athletics_events ae ON ar.event_id = ae.id
        JOIN teams t ON ar.team_id = t.id
        WHERE ae.organization_id = $1
          AND ae.status = 'completed'
          AND (ar.status IS NULL OR UPPER(ar.status) = 'OK')
          AND ar.placement IN (1, 2, 3)
          AND TRIM(COALESCE(ar.athlete_name, '')) <> ''
          ${sportClause}
        GROUP BY t.id, t.name, t.code, t.color, t.logo_url, LOWER(TRIM(ar.athlete_name))
        ORDER BY gold DESC, silver DESC, bronze DESC, total_points DESC, name ASC
        LIMIT 15
      `, params);
      return medalistsRes.rows;
    };

    if (scoringType === 'placement') {
      // Placement sport metrics (either a single placement sport OR 'All' when tournament is placement-only)
      const placementParams = targetSportId ? [req.orgId, targetSportId] : [req.orgId];
      const sportFilterSql = targetSportId ? 'AND ae.sport_id = $2' : '';

      const teamMetricsRes = await query(`
        WITH valid_results AS (
          SELECT ar.team_id, ar.event_id, ar.placement, ar.points
          FROM athletics_results ar
          JOIN athletics_events ae ON ar.event_id = ae.id
          WHERE ae.organization_id = $1
            AND ae.status = 'completed'
            AND (ar.status IS NULL OR UPPER(ar.status) = 'OK')
            ${sportFilterSql}
        )
        SELECT 
          t.id, t.code, t.name, t.color, t.logo_url,
          COUNT(DISTINCT vr.event_id)::int as events_entered,
          COUNT(DISTINCT vr.event_id)::int as played,
          COALESCE(SUM(CASE WHEN vr.placement = 1 THEN 1 ELSE 0 END), 0)::int as gold,
          COALESCE(SUM(CASE WHEN vr.placement = 2 THEN 1 ELSE 0 END), 0)::int as silver,
          COALESCE(SUM(CASE WHEN vr.placement = 3 THEN 1 ELSE 0 END), 0)::int as bronze,
          COALESCE(SUM(CASE WHEN vr.placement IN (1, 2, 3) THEN 1 ELSE 0 END), 0)::int as total_medals,
          COALESCE(SUM(CASE WHEN vr.placement = 1 THEN 1 ELSE 0 END), 0)::int as won,
          0::int as drawn,
          0::int as lost,
          COALESCE(SUM(vr.points), 0)::int as pf,
          COALESCE(SUM(vr.points), 0)::int as points,
          0::int as pa,
          COALESCE(SUM(vr.points), 0)::int as point_diff
        FROM teams t
        LEFT JOIN valid_results vr ON t.id = vr.team_id
        WHERE t.organization_id = $1
        GROUP BY t.id, t.code, t.name, t.color, t.logo_url
        ORDER BY pf DESC, gold DESC, silver DESC, bronze DESC, t.code ASC
      `, placementParams);
      teamMetrics = teamMetricsRes.rows;

      topScorers = [];
      topIndividualMedalists = await fetchTopIndividualMedalists(targetSportId);
    } else {
      // Points-based or Hybrid 'All'
      let teamMetricsSql = `
        SELECT 
          t.id, t.code, t.name, t.color, t.logo_url,
          COUNT(f.id)::int as played,
          COALESCE(SUM(CASE WHEN f.winner_id = t.id THEN 1 ELSE 0 END), 0)::int as won,
          COALESCE(SUM(CASE WHEN f.status = 'draw' THEN 1 ELSE 0 END), 0)::int as drawn,
          COALESCE(SUM(CASE WHEN (f.status = 'completed' AND f.winner_id != t.id) THEN 1 ELSE 0 END), 0)::int as lost,
          COALESCE(SUM(CASE WHEN f.team_a_id = t.id THEN f.score_a ELSE f.score_b END), 0)::int as pf,
          COALESCE(SUM(CASE WHEN f.team_a_id = t.id THEN f.score_b ELSE f.score_a END), 0)::int as pa,
          COALESCE(SUM(CASE WHEN f.team_a_id = t.id THEN f.score_a ELSE f.score_b END) - SUM(CASE WHEN f.team_a_id = t.id THEN f.score_b ELSE f.score_a END), 0)::int as point_diff
        FROM teams t
      `;
      if (sport && sport !== 'All') {
        teamMetricsSql += `
          LEFT JOIN fixtures f ON (f.team_a_id = t.id OR f.team_b_id = t.id) 
            AND f.status IN ('completed', 'draw') 
            AND f.organization_id = $1
            AND f.sport_id = $2
        `;
      } else {
        teamMetricsSql += `
          LEFT JOIN fixtures f ON (f.team_a_id = t.id OR f.team_b_id = t.id) 
            AND f.status IN ('completed', 'draw') 
            AND f.organization_id = $1
        `;
      }
      teamMetricsSql += `
        WHERE t.organization_id = $1
        GROUP BY t.id, t.code, t.name, t.color, t.logo_url
      `;
      
      const metricsParams = sport && sport !== 'All' ? [req.orgId, targetSportId] : [req.orgId];
      const teamMetricsRes = await query(teamMetricsSql, metricsParams);
      teamMetrics = teamMetricsRes.rows;

      if (!sport || sport === 'All') {
        // Fetch placement-based sport stats to enrich 'All' in hybrid tournaments without corrupting match W/L
        const placementMetricsRes = await query(`
          WITH valid_results AS (
            SELECT ar.team_id, ar.event_id, ar.placement, ar.points
            FROM athletics_results ar
            JOIN athletics_events ae ON ar.event_id = ae.id
            WHERE ae.organization_id = $1
              AND ae.status = 'completed'
              AND (ar.status IS NULL OR UPPER(ar.status) = 'OK')
          )
          SELECT 
            t.code,
            COUNT(DISTINCT vr.event_id)::int as events_entered,
            COALESCE(SUM(CASE WHEN vr.placement = 1 THEN 1 ELSE 0 END), 0)::int as gold,
            COALESCE(SUM(CASE WHEN vr.placement = 2 THEN 1 ELSE 0 END), 0)::int as silver,
            COALESCE(SUM(CASE WHEN vr.placement = 3 THEN 1 ELSE 0 END), 0)::int as bronze,
            COALESCE(SUM(CASE WHEN vr.placement IN (1, 2, 3) THEN 1 ELSE 0 END), 0)::int as total_medals,
            COALESCE(SUM(vr.points), 0)::int as placement_points
          FROM teams t
          LEFT JOIN valid_results vr ON t.id = vr.team_id
          WHERE t.organization_id = $1
          GROUP BY t.code
        `, [req.orgId]);

        const placementMap = {};
        placementMetricsRes.rows.forEach(r => {
          placementMap[r.code] = r;
        });

        teamMetrics = teamMetrics.map(t => {
          const pm = placementMap[t.code];
          if (pm) {
            return {
              ...t,
              events_entered: pm.events_entered,
              gold: pm.gold,
              silver: pm.silver,
              bronze: pm.bronze,
              total_medals: pm.total_medals,
              placement_points: pm.placement_points
            };
          }
          return t;
        });

        if (hasPlacementSports) {
          topIndividualMedalists = await fetchTopIndividualMedalists(null);
        }
      }

      // Sort by wins and point diff
      teamMetrics.sort((a, b) => {
        if (b.won !== a.won) return b.won - a.won;
        if (b.point_diff !== a.point_diff) return b.point_diff - a.point_diff;
        return (b.total_medals || 0) - (a.total_medals || 0);
      });

      // Query Records (Biggest Blowout, etc.)
      let recordsFilter = ` WHERE f.status IN ('completed', 'draw') AND f.organization_id = $1`;
      const recordsParams = [req.orgId];
      if (sport && sport !== 'All') {
        recordsFilter += ` AND f.sport_id = $2`;
        recordsParams.push(targetSportId);
      }

      const blowoutSql = `
        SELECT f.*, 
          a.code as team_a_code, a.name as team_a_name, a.logo_url as team_a_logo, a.color as team_a_color,
          b.code as team_b_code, b.name as team_b_name, b.logo_url as team_b_logo, b.color as team_b_color,
          s.name as sport_name
        FROM fixtures f
        JOIN teams a ON f.team_a_id = a.id
        JOIN teams b ON f.team_b_id = b.id
        JOIN sports s ON f.sport_id = s.id
        ${recordsFilter}
        ORDER BY ABS(f.score_a - f.score_b) DESC NULLS LAST
        LIMIT 1
      `;

      const highestScoringSql = `
        SELECT f.*, 
          a.code as team_a_code, a.name as team_a_name, a.logo_url as team_a_logo, a.color as team_a_color,
          b.code as team_b_code, b.name as team_b_name, b.logo_url as team_b_logo, b.color as team_b_color,
          s.name as sport_name
        FROM fixtures f
        JOIN teams a ON f.team_a_id = a.id
        JOIN teams b ON f.team_b_id = b.id
        JOIN sports s ON f.sport_id = s.id
        ${recordsFilter}
        ORDER BY (f.score_a + f.score_b) DESC NULLS LAST
        LIMIT 1
      `;

      const lowestScoringSql = `
        SELECT f.*, 
          a.code as team_a_code, a.name as team_a_name, a.logo_url as team_a_logo, a.color as team_a_color,
          b.code as team_b_code, b.name as team_b_name, b.logo_url as team_b_logo, b.color as team_b_color,
          s.name as sport_name
        FROM fixtures f
        JOIN teams a ON f.team_a_id = a.id
        JOIN teams b ON f.team_b_id = b.id
        JOIN sports s ON f.sport_id = s.id
        ${recordsFilter}
        ORDER BY (f.score_a + f.score_b) ASC NULLS LAST
        LIMIT 1
      `;

      const [blowoutRes, highestRes, lowestRes] = await Promise.all([
        query(blowoutSql, recordsParams),
        query(highestScoringSql, recordsParams),
        query(lowestScoringSql, recordsParams)
      ]);

      records = {
        biggestBlowout: blowoutRes.rows[0] || null,
        highestScoring: highestRes.rows[0] || null,
        lowestScoring: lowestRes.rows[0] || null
      };

      // Query Top Scorers
      let topScorersSql = `
        SELECT p.id, p.name, p.jersey_number, t.name as team_name, t.code as team_code, t.color as team_color, t.logo_url as team_logo, SUM(ps.points_scored) as total_points
        FROM players p
        JOIN player_stats ps ON p.id = ps.player_id
        JOIN fixtures f ON ps.fixture_id = f.id
        JOIN sports s ON f.sport_id = s.id
        JOIN teams t ON p.team_id = t.id
        WHERE t.organization_id = $1
      `;
      const scorerParams = [req.orgId];
      if (sport && sport !== 'All') {
        topScorersSql += ` AND f.sport_id = $2`;
        scorerParams.push(targetSportId);
      }
      topScorersSql += `
        GROUP BY p.id, p.name, p.jersey_number, t.name, t.code, t.color, t.logo_url
        ORDER BY total_points DESC
        LIMIT 10
      `;

      const topScorersRes = await query(topScorersSql, scorerParams);
      topScorers = topScorersRes.rows;
    }

    res.json({
      reportMode,
      scoringSystem,
      teamMetrics,
      topScorers,
      topIndividualMedalists,
      records
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
