import { Router } from 'express';
import { query } from '../db.js';
import { authMiddleware, requireAdmin } from '../middleware/auth.js';

const router = Router();

// Helper to format ms to mm:ss.xx
function formatTimeMs(ms) {
  if (ms == null || isNaN(ms)) return '';
  const totalSeconds = ms / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = (totalSeconds % 60).toFixed(2);
  return minutes > 0 
    ? `${minutes}:${seconds.padStart(5, '0')}`
    : `${seconds}s`;
}

// GET /api/reports/templates
// Returns all report templates for current organization
router.get('/templates', async (req, res) => {
  try {
    const result = await query(`
      SELECT rt.*, u.name as creator_name
      FROM report_templates rt
      LEFT JOIN users u ON rt.created_by = u.id
      WHERE rt.organization_id = $1
      ORDER BY rt.is_favorite DESC, rt.updated_at DESC
    `, [req.orgId]);
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching report templates:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/reports/templates/:id
router.get('/templates/:id', async (req, res) => {
  try {
    const result = await query(`
      SELECT rt.*, u.name as creator_name
      FROM report_templates rt
      LEFT JOIN users u ON rt.created_by = u.id
      WHERE rt.id = $1 AND rt.organization_id = $2
    `, [req.params.id, req.orgId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Report template not found' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Error fetching report template:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/reports/templates
// Create a new report template
router.post('/templates', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const { name, description, category, data_source, orientation, page_size, is_favorite, config } = req.body;
    if (!name || !data_source || !config) {
      return res.status(400).json({ error: 'Name, data_source, and config are required' });
    }

    const result = await query(`
      INSERT INTO report_templates (
        organization_id, name, description, category, data_source, orientation, page_size, is_favorite, config, created_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `, [
      req.orgId,
      name.trim(),
      description || null,
      category || 'custom',
      data_source,
      orientation || 'portrait',
      page_size || 'a4',
      is_favorite ? true : false,
      JSON.stringify(config),
      req.user?.id || null
    ]);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Error creating report template:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/reports/templates/:id
// Update an existing report template
router.put('/templates/:id', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const { name, description, category, data_source, orientation, page_size, is_favorite, config } = req.body;
    
    // Verify template exists in this tenant
    const check = await query('SELECT id FROM report_templates WHERE id = $1 AND organization_id = $2', [req.params.id, req.orgId]);
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Template not found' });
    }

    const result = await query(`
      UPDATE report_templates SET
        name = COALESCE($1, name),
        description = COALESCE($2, description),
        category = COALESCE($3, category),
        data_source = COALESCE($4, data_source),
        orientation = COALESCE($5, orientation),
        page_size = COALESCE($6, page_size),
        is_favorite = COALESCE($7, is_favorite),
        config = COALESCE($8, config),
        updated_at = NOW()
      WHERE id = $9 AND organization_id = $10
      RETURNING *
    `, [
      name ? name.trim() : null,
      description,
      category,
      data_source,
      orientation,
      page_size,
      typeof is_favorite === 'boolean' ? is_favorite : null,
      config ? JSON.stringify(config) : null,
      req.params.id,
      req.orgId
    ]);

    res.json(result.rows[0]);
  } catch (err) {
    console.error('Error updating report template:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/reports/templates/:id
// Delete a report template
router.delete('/templates/:id', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const result = await query(`
      DELETE FROM report_templates
      WHERE id = $1 AND organization_id = $2
      RETURNING id
    `, [req.params.id, req.orgId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Template not found' });
    }

    res.json({ success: true, id: result.rows[0].id });
  } catch (err) {
    console.error('Error deleting report template:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/reports/preview
// Dynamic query engine to fetch tabular data for custom reports
router.post('/preview', async (req, res) => {
  try {
    const { dataSource, filters = {}, limit = 500 } = req.body;

    if (!dataSource) {
      return res.status(400).json({ error: 'dataSource is required' });
    }

    let rows = [];

    if (dataSource === 'placement_events') {
      let filterClauses = ['ae.organization_id = $1'];
      let params = [req.orgId];
      let paramIndex = 2;

      if (filters.sportId && filters.sportId !== 'all') {
        filterClauses.push(`ae.sport_id = $${paramIndex++}`);
        params.push(filters.sportId);
      }
      if (filters.status && filters.status !== 'all') {
        filterClauses.push(`ae.status = $${paramIndex++}`);
        params.push(filters.status);
      }
      if (filters.gender && filters.gender !== 'all') {
        if (filters.gender === 'boys') {
          filterClauses.push(`(ae.category ILIKE '%boy%' OR ae.category ILIKE '%men%')`);
        } else if (filters.gender === 'girls') {
          filterClauses.push(`(ae.category ILIKE '%girl%' OR ae.category ILIKE '%women%')`);
        } else {
          filterClauses.push(`ae.category ILIKE '%mixed%'`);
        }
      }
      if (filters.ageCategory && filters.ageCategory !== 'all') {
        filterClauses.push(`ae.category ILIKE $${paramIndex++}`);
        params.push(`%${filters.ageCategory}%`);
      }
      if (filters.teamId && filters.teamId !== 'all') {
        filterClauses.push(`ar.team_id = $${paramIndex++}`);
        params.push(filters.teamId);
      }

      const sql = `
        SELECT 
          ae.id as event_id,
          ae.name as event_name,
          ae.category,
          ae.status as event_status,
          ae.scheduled_at,
          ae.is_relay,
          s.name as sport_name,
          v.name as venue_name,
          ar.id as result_id,
          COALESCE(ar.lane_or_position, ROW_NUMBER() OVER (PARTITION BY ae.id ORDER BY ar.id)) as lane_number,
          ar.athlete_name,
          ar.time_ms,
          ar.distance_m,
          ar.placement as place_rank,
          ar.points,
          ar.status as result_status,
          ar.notes,
          t.name as team_name,
          t.code as team_code,
          t.color as team_color
        FROM athletics_events ae
        JOIN sports s ON ae.sport_id = s.id
        LEFT JOIN venues v ON ae.venue_id = v.id
        LEFT JOIN athletics_results ar ON ar.event_id = ae.id
        LEFT JOIN teams t ON ar.team_id = t.id
        WHERE ${filterClauses.join(' AND ')}
        ORDER BY ae.scheduled_at ASC NULLS LAST, ae.id ASC, ar.id ASC
        LIMIT ${parseInt(limit, 10) || 500}
      `;

      const result = await query(sql, params);
      
      // Index event numbering
      const eventNumbers = {};
      let curEvtNum = 1;
      
      rows = result.rows.map(r => {
        if (!eventNumbers[r.event_id]) {
          eventNumbers[r.event_id] = curEvtNum++;
        }

        const officialResult = r.time_ms 
          ? formatTimeMs(r.time_ms)
          : (r.distance_m != null ? `${r.distance_m}m` : '');

        const cat = r.category || '';
        const isBoys = /boy|male|men/i.test(cat);
        const isGirls = /girl|female|women/i.test(cat);
        const gender = isBoys ? 'BOYS' : (isGirls ? 'GIRLS' : (cat ? 'MIXED' : '-'));
        const ageMatch = cat.match(/U\d{1,2}|Open/i);
        const ageCategory = ageMatch ? ageMatch[0].toUpperCase() : (cat || 'Open');

        const isDq = r.result_status === 'DQ' || r.place_rank === 0;

        return {
          event_number: eventNumbers[r.event_id],
          event_name: r.event_name || 'Event',
          sport_name: r.sport_name || '',
          venue_name: r.venue_name || '',
          gender: gender,
          age_category: ageCategory,
          round: r.is_relay ? 'Relay Final' : 'Final',
          lane_number: r.lane_number != null ? r.lane_number : '-',
          athlete_name: r.athlete_name || (r.team_name ? `${r.team_name} Squad` : 'Unassigned'),
          team_name: r.team_name || '-',
          team_code: r.team_code || '',
          seed_time: '-',
          official_time: isDq ? `DQ (${r.notes || 'Disqualified'})` : (officialResult || '-'),
          place_rank: r.place_rank && r.place_rank > 0 ? `${r.place_rank}${getOrdinal(r.place_rank)}` : '-',
          points: r.points != null ? r.points : 0,
          status: r.event_status,
          judge_initials: ''
        };
      });

    } else if (dataSource === 'match_fixtures') {
      let filterClauses = ['f.organization_id = $1'];
      let params = [req.orgId];
      let paramIndex = 2;

      if (filters.sportId && filters.sportId !== 'all') {
        filterClauses.push(`f.sport_id = $${paramIndex++}`);
        params.push(filters.sportId);
      }
      if (filters.status && filters.status !== 'all') {
        filterClauses.push(`f.status = $${paramIndex++}`);
        params.push(filters.status);
      }
      if (filters.venueId && filters.venueId !== 'all') {
        filterClauses.push(`f.venue_id = $${paramIndex++}`);
        params.push(filters.venueId);
      }
      if (filters.ageGroup && filters.ageGroup !== 'all') {
        filterClauses.push(`(f.round ILIKE $${paramIndex} OR f.notes ILIKE $${paramIndex})`);
        params.push(`%${filters.ageGroup}%`);
        paramIndex++;
      }

      const sql = `
        SELECT 
          f.id as fixture_id,
          f.round,
          f.scheduled_at,
          f.status,
          f.score_a,
          f.score_b,
          f.score_details,
          f.winner_id,
          s.name as sport_name,
          v.name as venue_name,
          ta.name as team_a_name,
          ta.code as team_a_code,
          tb.name as team_b_name,
          tb.code as team_b_code,
          w.name as winner_name
        FROM fixtures f
        JOIN sports s ON f.sport_id = s.id
        LEFT JOIN venues v ON f.venue_id = v.id
        LEFT JOIN teams ta ON f.team_a_id = ta.id
        LEFT JOIN teams tb ON f.team_b_id = tb.id
        LEFT JOIN teams w ON f.winner_id = w.id
        WHERE ${filterClauses.join(' AND ')}
        ORDER BY f.scheduled_at ASC NULLS LAST, f.id ASC
        LIMIT ${parseInt(limit, 10) || 500}
      `;

      const result = await query(sql, params);
      rows = result.rows.map(r => {
        let winner = '-';
        if (r.status === 'completed' || r.status === 'draw') {
          if (r.winner_name) winner = r.winner_name;
          else if (r.status === 'draw') winner = 'Draw';
          else if (r.score_a > r.score_b) winner = r.team_a_name;
          else if (r.score_b > r.score_a) winner = r.team_b_name;
        }

        const ageMatch = (r.round && r.round.match(/U\d{1,2}|Open/i)) || null;
        const ageGroup = ageMatch ? ageMatch[0].toUpperCase() : 'Open';

        return {
          fixture_id: `#${r.fixture_id}`,
          sport_name: r.sport_name,
          scheduled_time: r.scheduled_at ? new Date(r.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-',
          scheduled_date: r.scheduled_at ? new Date(r.scheduled_at).toLocaleDateString() : '-',
          venue_name: r.venue_name || 'TBD',
          round: r.round || 'League',
          age_group: ageGroup,
          team_a_name: r.team_a_name || 'TBD',
          team_b_name: r.team_b_name || 'TBD',
          score: (r.status === 'completed' || r.status === 'in_progress' || r.status === 'draw') ? `${r.score_a ?? 0} - ${r.score_b ?? 0}` : 'vs',
          status: (r.status || 'scheduled').toUpperCase(),
          winner: winner
        };
      });

    } else if (dataSource === 'standings_medals') {
      // Aggregate standings and medals by team
      const sql = `
        SELECT 
          t.id as team_id,
          t.name as team_name,
          t.code as team_code,
          t.color as team_color,
          COALESCE(fx.played, 0) as played,
          COALESCE(fx.won, 0) as won,
          COALESCE(fx.drawn, 0) as drawn,
          COALESCE(fx.lost, 0) as lost,
          COALESCE(fx.league_points, 0) as league_points,
          COALESCE(m.gold_count, 0) as gold_count,
          COALESCE(m.silver_count, 0) as silver_count,
          COALESCE(m.bronze_count, 0) as bronze_count,
          COALESCE(m.athletics_points, 0) as athletics_points
        FROM teams t
        LEFT JOIN (
          SELECT 
            team_sub.team_id,
            COUNT(CASE WHEN f.status IN ('completed', 'draw') THEN 1 END) as played,
            COUNT(CASE WHEN f.winner_id = team_sub.team_id THEN 1 END) as won,
            COUNT(CASE WHEN f.status = 'draw' THEN 1 END) as drawn,
            COUNT(CASE WHEN f.status = 'completed' AND f.winner_id IS NOT NULL AND f.winner_id != team_sub.team_id THEN 1 END) as lost,
            SUM(CASE 
              WHEN f.winner_id = team_sub.team_id THEN COALESCE(s.win_points, 3) 
              WHEN f.status = 'draw' THEN COALESCE(s.draw_points, 1) 
              ELSE 0 
            END) as league_points
          FROM (
            SELECT id as team_id FROM teams WHERE organization_id = $1
          ) team_sub
          JOIN fixtures f ON (f.team_a_id = team_sub.team_id OR f.team_b_id = team_sub.team_id) AND f.organization_id = $1
          JOIN sports s ON f.sport_id = s.id
          GROUP BY team_sub.team_id
        ) fx ON fx.team_id = t.id
        LEFT JOIN (
          SELECT 
            ar.team_id,
            COUNT(CASE WHEN ar.placement = 1 THEN 1 END) as gold_count,
            COUNT(CASE WHEN ar.placement = 2 THEN 1 END) as silver_count,
            COUNT(CASE WHEN ar.placement = 3 THEN 1 END) as bronze_count,
            SUM(COALESCE(ar.points, 0)) as athletics_points
          FROM athletics_results ar
          JOIN athletics_events ae ON ar.event_id = ae.id
          WHERE ae.organization_id = $1
          GROUP BY ar.team_id
        ) m ON m.team_id = t.id
        WHERE t.organization_id = $1
        ORDER BY (COALESCE(fx.league_points, 0) + COALESCE(m.athletics_points, 0)) DESC, m.gold_count DESC, m.silver_count DESC
      `;

      const result = await query(sql, [req.orgId]);
      let rank = 1;
      rows = result.rows.map(r => {
        const totalMedals = Number(r.gold_count) + Number(r.silver_count) + Number(r.bronze_count);
        const totalPoints = Number(r.league_points) + Number(r.athletics_points);
        return {
          position_rank: rank++,
          team_name: r.team_name,
          team_code: r.team_code || '',
          sport_name: 'Tournament Aggregate',
          played: Number(r.played),
          won: Number(r.won),
          drawn: Number(r.drawn),
          lost: Number(r.lost),
          gold_count: Number(r.gold_count),
          silver_count: Number(r.silver_count),
          bronze_count: Number(r.bronze_count),
          total_medals: totalMedals,
          total_points: totalPoints
        };
      });

    } else if (dataSource === 'rosters_athletes') {
      // Extract unique athletes from results
      const sql = `
        SELECT 
          ar.athlete_name,
          t.name as team_name,
          t.code as team_code,
          STRING_AGG(DISTINCT ae.category, ', ') as categories,
          STRING_AGG(DISTINCT ae.name, ', ') as registered_events,
          COUNT(ar.id) as total_events,
          MIN(CASE WHEN ar.placement IS NOT NULL AND ar.placement > 0 THEN ar.placement END) as best_place
        FROM athletics_results ar
        JOIN athletics_events ae ON ar.event_id = ae.id
        JOIN teams t ON ar.team_id = t.id
        WHERE ae.organization_id = $1 AND ar.athlete_name IS NOT NULL AND TRIM(ar.athlete_name) != ''
        GROUP BY ar.athlete_name, t.name, t.code
        ORDER BY t.name ASC, ar.athlete_name ASC
      `;

      const result = await query(sql, [req.orgId]);
      let bib = 101;
      rows = result.rows.map(r => {
        const cat = r.categories || '';
        const isBoys = /boy|male|men/i.test(cat);
        const isGirls = /girl|female|women/i.test(cat);
        const gender = isBoys ? 'BOYS' : (isGirls ? 'GIRLS' : (cat ? 'MIXED' : '-'));
        const ageMatch = cat.match(/U\d{1,2}|Open/i);
        const ageCategory = ageMatch ? ageMatch[0].toUpperCase() : 'Open';

        return {
          bib_number: bib++,
          athlete_name: r.athlete_name,
          team_name: r.team_name,
          team_code: r.team_code,
          gender: gender,
          age_category: ageCategory,
          registered_events: r.registered_events || '-',
          total_events: Number(r.total_events),
          best_place: r.best_place ? `${r.best_place}${getOrdinal(r.best_place)}` : '-'
        };
      });
    }

    res.json({
      dataSource,
      totalCount: rows.length,
      rows
    });
  } catch (err) {
    console.error('Error in reports preview:', err);
    res.status(500).json({ error: err.message });
  }
});

function getOrdinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
}

export default router;

