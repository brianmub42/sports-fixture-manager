import { Router } from 'express';
import { query } from '../db.js';
import { authMiddleware, requireAdmin } from '../middleware/auth.js';

const router = Router();

// Helper to format ms to mm:ss.xx
function formatTimeMs(ms) {
  if (ms == null || isNaN(ms) || Number(ms) <= 0) return '';
  const totalSeconds = Number(ms) / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = (totalSeconds % 60).toFixed(2);
  return minutes > 0
    ? `${minutes}:${seconds.padStart(5, '0')}`
    : `${seconds}s`;
}

function getOrdinal(n) {
  const num = Number(n);
  if (!num || isNaN(num)) return '';
  const s = ['th', 'st', 'nd', 'rd'];
  const v = num % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
}

// Parse gender and age group cleanly with strict word boundaries (preventing 'women'/'female' from matching 'men'/'male')
function parseCategoryMeta(rawCategory) {
  const cat = String(rawCategory || '').trim();
  if (!cat) return { gender: 'OPEN', ageCategory: 'Open' };

  const isGirls = /\b(girls?|female|women|ladies)\b/i.test(cat);
  const isBoys = /\b(boys?|male|men)\b/i.test(cat) && !isGirls;
  const isMixed = /\b(mixed|co-?ed)\b/i.test(cat);
  const gender = isGirls ? 'GIRLS' : (isBoys ? 'BOYS' : (isMixed ? 'MIXED' : 'OPEN'));

  const uMatch = cat.match(/\b(U\d{1,2})\b/i);
  if (uMatch) {
    return { gender, ageCategory: uMatch[1].toUpperCase() };
  }
  const underMatch = cat.match(/\bUnder\s+(\d{1,2})\b/i);
  if (underMatch) {
    return { gender, ageCategory: `U${underMatch[1]}` };
  }

  const stripped = cat
    .replace(/\b(boys?|girls?|male|female|men|women|ladies|mixed|co-?ed)\b/gi, '')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    gender,
    ageCategory: stripped || 'Open'
  };
}

function matchesGenderFilter(parsedGender, rawCat, filterGender) {
  if (!filterGender || filterGender === 'all') return true;
  const fg = String(filterGender).toLowerCase().trim();
  if (fg === 'boys' || fg === 'male') return parsedGender === 'BOYS';
  if (fg === 'girls' || fg === 'female') return parsedGender === 'GIRLS';
  if (fg === 'mixed') return parsedGender === 'MIXED';
  return parsedGender.toLowerCase() === fg || String(rawCat || '').toLowerCase().includes(fg);
}

function matchesAgeFilter(parsedAge, rawCat, filterAge) {
  if (!filterAge || filterAge === 'all') return true;
  const fa = String(filterAge).toLowerCase().trim();
  return (
    String(parsedAge || '').toLowerCase() === fa ||
    String(rawCat || '').toLowerCase().includes(fa)
  );
}

function matchesStatusFilter(rawStatus, filterStatus) {
  if (!filterStatus || filterStatus === 'all') return true;
  const fs = String(filterStatus).toLowerCase().trim();
  const st = String(rawStatus || 'upcoming').toLowerCase().trim();
  if (fs === 'scheduled' || fs === 'upcoming') {
    return st === 'scheduled' || st === 'upcoming' || st === 'pending';
  }
  if (fs === 'completed') {
    return st === 'completed' || st === 'draw' || st === 'finished';
  }
  return st === fs;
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

    const cleanName = name.trim();
    const normalizedConfig = {
      ...config,
      title: (config.title && config.title.trim().length > 1) ? config.title.trim() : cleanName
    };

    const result = await query(`
      INSERT INTO report_templates (
        organization_id, name, description, category, data_source, orientation, page_size, is_favorite, config, created_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `, [
      req.orgId,
      cleanName,
      description || null,
      category || 'custom',
      data_source,
      orientation || 'portrait',
      page_size || 'a4',
      is_favorite ? true : false,
      JSON.stringify(normalizedConfig),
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

    const check = await query('SELECT id FROM report_templates WHERE id = $1 AND organization_id = $2', [req.params.id, req.orgId]);
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Template not found' });
    }

    const cleanName = name ? name.trim() : null;
    const normalizedConfig = config
      ? {
          ...config,
          title: (config.title && config.title.trim().length > 1) ? config.title.trim() : (cleanName || config.title || '')
        }
      : null;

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
      cleanName,
      description,
      category,
      data_source,
      orientation,
      page_size,
      typeof is_favorite === 'boolean' ? is_favorite : null,
      normalizedConfig ? JSON.stringify(normalizedConfig) : null,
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
    const { dataSource, filters = {}, columns = [], groupBy = 'none', limit = 1000 } = req.body;
    const maxRows = Math.min(Math.max(parseInt(limit, 10) || 1000, 1), 5000);

    if (!dataSource) {
      return res.status(400).json({ error: 'dataSource is required' });
    }

    let rows = [];

    if (dataSource === 'placement_events') {
      const sql = `
        SELECT 
          ae.id as event_id,
          ae.name as event_name,
          ae.category,
          ae.status as event_status,
          ae.scheduled_at,
          ae.is_relay,
          ae.sport_id,
          ae.venue_id,
          s.name as sport_name,
          v.name as venue_name,
          ar.id as result_id,
          ar.team_id,
          COALESCE(ar.lane_or_position, ROW_NUMBER() OVER (PARTITION BY ae.id ORDER BY COALESCE(ar.placement, 999) ASC, ar.id ASC)) as lane_number,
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
        WHERE ae.organization_id = $1
        ORDER BY ae.scheduled_at ASC NULLS LAST, ae.id ASC, COALESCE(ar.placement, 999) ASC, ar.id ASC
      `;

      const result = await query(sql, [req.orgId]);

      const eventNumbers = {};
      let curEvtNum = 1;
      result.rows.forEach(r => {
        if (!eventNumbers[r.event_id]) {
          eventNumbers[r.event_id] = curEvtNum++;
        }
      });

      const filtered = result.rows.filter(r => {
        if (filters.sportId && filters.sportId !== 'all' && String(r.sport_id) !== String(filters.sportId)) {
          return false;
        }
        if (!matchesStatusFilter(r.event_status, filters.status)) {
          return false;
        }
        const { gender, ageCategory } = parseCategoryMeta(r.category);
        if (!matchesGenderFilter(gender, r.category, filters.gender)) {
          return false;
        }
        if (!matchesAgeFilter(ageCategory, r.category, filters.ageCategory)) {
          return false;
        }
        if (filters.teamId && filters.teamId !== 'all' && String(r.team_id) !== String(filters.teamId)) {
          return false;
        }
        return true;
      });

      rows = filtered.slice(0, maxRows).map(r => {
        const officialResult = r.time_ms
          ? formatTimeMs(r.time_ms)
          : (r.distance_m != null ? `${r.distance_m}m` : '');

        const { gender, ageCategory } = parseCategoryMeta(r.category);
        const isDq = r.result_status === 'DQ' || r.place_rank === 0;
        const cleanAthlete = r.athlete_name && String(r.athlete_name).trim()
          ? String(r.athlete_name).trim()
          : (r.team_name ? `${r.team_name} Competitor` : 'Scheduled / Open Entry');

        return {
          event_number: eventNumbers[r.event_id] || 1,
          event_name: r.event_name || 'Event',
          sport_name: r.sport_name || '',
          venue_name: r.venue_name || 'Main Arena',
          gender,
          age_category: ageCategory,
          round: r.is_relay ? 'Relay Final' : 'Final',
          lane_number: r.result_id ? (r.lane_number != null ? r.lane_number : '-') : '-',
          athlete_name: cleanAthlete,
          team_name: r.team_name || 'All Houses',
          team_code: r.team_code || '',
          seed_time: '-',
          official_time: isDq ? `DQ (${r.notes || 'Disqualified'})` : (officialResult || (r.points != null ? `${r.points} pts` : '-')),
          place_rank: r.place_rank && r.place_rank > 0 ? `${r.place_rank}${getOrdinal(r.place_rank)}` : '-',
          points: r.points != null ? Number(r.points) : 0,
          status: String(r.event_status || 'upcoming').toUpperCase(),
          judge_initials: ''
        };
      });

    } else if (dataSource === 'match_fixtures') {
      const sql = `
        SELECT 
          f.id as fixture_id,
          f.sport_id,
          f.venue_id,
          f.team_a_id,
          f.team_b_id,
          f.round,
          f.notes,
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
        WHERE f.organization_id = $1
        ORDER BY f.scheduled_at ASC NULLS LAST, f.id ASC
      `;

      const result = await query(sql, [req.orgId]);

      if (result.rows.length > 0) {
        const filtered = result.rows.filter(r => {
          if (filters.sportId && filters.sportId !== 'all' && String(r.sport_id) !== String(filters.sportId)) {
            return false;
          }
          if (!matchesStatusFilter(r.status, filters.status)) {
            return false;
          }
          if (filters.venueId && filters.venueId !== 'all' && String(r.venue_id) !== String(filters.venueId)) {
            return false;
          }
          if (filters.teamId && filters.teamId !== 'all') {
            if (String(r.team_a_id) !== String(filters.teamId) && String(r.team_b_id) !== String(filters.teamId)) {
              return false;
            }
          }
          const { gender, ageCategory } = parseCategoryMeta(r.round || r.notes || '');
          if (!matchesGenderFilter(gender, r.round || r.notes, filters.gender)) {
            return false;
          }
          const ageFilter = filters.ageCategory || filters.ageGroup;
          if (!matchesAgeFilter(ageCategory, r.round || r.notes, ageFilter)) {
            return false;
          }
          return true;
        });

        rows = filtered.slice(0, maxRows).map(r => {
          let winner = '-';
          if (r.status === 'completed' || r.status === 'draw') {
            if (r.winner_name) winner = r.winner_name;
            else if (r.status === 'draw') winner = 'Draw';
            else if (r.score_a > r.score_b) winner = r.team_a_name;
            else if (r.score_b > r.score_a) winner = r.team_b_name;
          }

          const { gender, ageCategory } = parseCategoryMeta(r.round || r.notes || '');

          return {
            fixture_id: `#${r.fixture_id}`,
            sport_name: r.sport_name,
            scheduled_time: r.scheduled_at ? new Date(r.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-',
            scheduled_date: r.scheduled_at ? new Date(r.scheduled_at).toLocaleDateString() : '-',
            venue_name: r.venue_name || 'Main Arena',
            round: r.round || 'League',
            gender,
            age_group: ageCategory,
            age_category: ageCategory,
            team_a_name: r.team_a_name || 'TBD',
            team_b_name: r.team_b_name || 'TBD',
            score: (r.status === 'completed' || r.status === 'in_progress' || r.status === 'draw') ? `${r.score_a ?? 0} - ${r.score_b ?? 0}` : 'vs',
            status: (r.status || 'upcoming').toUpperCase(),
            winner
          };
        });
      } else {
        // Fallback for placement-only / swimming gala workspaces so match_fixtures schedule still populates events
        const evSql = `
          SELECT 
            ae.id as event_id,
            ae.name as event_name,
            ae.category,
            ae.status,
            ae.scheduled_at,
            ae.sport_id,
            ae.venue_id,
            s.name as sport_name,
            v.name as venue_name,
            MAX(CASE WHEN ar.placement = 1 THEN t.name END) as first_team,
            MAX(CASE WHEN ar.placement = 2 THEN t.name END) as second_team,
            MAX(CASE WHEN ar.placement = 1 THEN ar.points END) as first_pts
          FROM athletics_events ae
          JOIN sports s ON ae.sport_id = s.id
          LEFT JOIN venues v ON ae.venue_id = v.id
          LEFT JOIN athletics_results ar ON ar.event_id = ae.id
          LEFT JOIN teams t ON ar.team_id = t.id
          WHERE ae.organization_id = $1
          GROUP BY ae.id, s.name, v.name
          ORDER BY ae.scheduled_at ASC NULLS LAST, ae.id ASC
        `;
        const evRes = await query(evSql, [req.orgId]);
        rows = evRes.rows
          .filter(r => {
            if (filters.sportId && filters.sportId !== 'all' && String(r.sport_id) !== String(filters.sportId)) return false;
            if (!matchesStatusFilter(r.status, filters.status)) return false;
            const { gender, ageCategory } = parseCategoryMeta(r.category);
            if (!matchesGenderFilter(gender, r.category, filters.gender)) return false;
            if (!matchesAgeFilter(ageCategory, r.category, filters.ageCategory || filters.ageGroup)) return false;
            return true;
          })
          .slice(0, maxRows)
          .map((r, idx) => {
            const { gender, ageCategory } = parseCategoryMeta(r.category);
            return {
              fixture_id: `#${idx + 1}`,
              sport_name: r.sport_name,
              scheduled_time: r.scheduled_at ? new Date(r.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-',
              scheduled_date: r.scheduled_at ? new Date(r.scheduled_at).toLocaleDateString() : '-',
              venue_name: r.venue_name || 'Main Pool / Arena',
              round: r.category || 'Final',
              gender,
              age_group: ageCategory,
              age_category: ageCategory,
              team_a_name: r.event_name || 'Event',
              team_b_name: r.second_team ? `2nd: ${r.second_team}` : 'All Houses',
              score: r.first_team ? `1st: ${r.first_team}` : 'Scheduled',
              status: (r.status || 'upcoming').toUpperCase(),
              winner: r.first_team || '-'
            };
          });
      }

    } else if (dataSource === 'standings_medals') {
      const colKeys = Array.isArray(columns) ? columns.map(c => c.key) : [];
      const wantsGender = groupBy === 'gender' || colKeys.includes('gender') || (filters.gender && filters.gender !== 'all');
      const wantsAge = groupBy === 'age_category' || colKeys.includes('age_category') || (filters.ageCategory && filters.ageCategory !== 'all');

      if (wantsGender || wantsAge) {
        // Breakdown standings by Team + Gender (+ Age Category if requested)
        const arSql = `
          SELECT 
            ar.id as result_id,
            ar.team_id,
            ar.placement,
            ar.points,
            ar.status as result_status,
            ae.id as event_id,
            ae.category,
            ae.status as event_status,
            ae.sport_id,
            s.name as sport_name,
            t.name as team_name,
            t.code as team_code
          FROM athletics_results ar
          JOIN athletics_events ae ON ar.event_id = ae.id
          JOIN sports s ON ae.sport_id = s.id
          JOIN teams t ON ar.team_id = t.id
          WHERE ae.organization_id = $1
        `;
        const arRes = await query(arSql, [req.orgId]);

        const filteredAr = arRes.rows.filter(r => {
          if (filters.sportId && filters.sportId !== 'all' && String(r.sport_id) !== String(filters.sportId)) return false;
          if (!matchesStatusFilter(r.event_status, filters.status)) return false;
          if (filters.teamId && filters.teamId !== 'all' && String(r.team_id) !== String(filters.teamId)) return false;
          const { gender, ageCategory } = parseCategoryMeta(r.category);
          if (!matchesGenderFilter(gender, r.category, filters.gender)) return false;
          if (!matchesAgeFilter(ageCategory, r.category, filters.ageCategory)) return false;
          return true;
        });

        if (filteredAr.length > 0) {
          const bucketMap = new Map();

          filteredAr.forEach(r => {
            const { gender, ageCategory } = parseCategoryMeta(r.category);
            const gKey = wantsGender ? gender : 'All Genders';
            const aKey = wantsAge ? ageCategory : 'All Ages';
            const mapKey = `${r.team_id}__${gKey}__${aKey}`;

            if (!bucketMap.has(mapKey)) {
              bucketMap.set(mapKey, {
                team_id: r.team_id,
                team_name: r.team_name,
                team_code: r.team_code || '',
                sport_name: r.sport_name || 'Tournament Aggregate',
                gender: gKey,
                age_category: aKey,
                eventsSet: new Set(),
                gold_count: 0,
                silver_count: 0,
                bronze_count: 0,
                total_points: 0
              });
            }

            const entry = bucketMap.get(mapKey);
            entry.eventsSet.add(r.event_id);
            const place = Number(r.placement);
            if (place === 1) entry.gold_count += 1;
            else if (place === 2) entry.silver_count += 1;
            else if (place === 3) entry.bronze_count += 1;
            entry.total_points += Number(r.points) || 0;
          });

          const sorted = Array.from(bucketMap.values()).sort((a, b) => {
            if (groupBy === 'gender' && a.gender !== b.gender) return a.gender.localeCompare(b.gender);
            if (groupBy === 'age_category' && a.age_category !== b.age_category) return a.age_category.localeCompare(b.age_category);
            if (b.total_points !== a.total_points) return b.total_points - a.total_points;
            if (b.gold_count !== a.gold_count) return b.gold_count - a.gold_count;
            if (b.silver_count !== a.silver_count) return b.silver_count - a.silver_count;
            if (b.bronze_count !== a.bronze_count) return b.bronze_count - a.bronze_count;
            return a.team_name.localeCompare(b.team_name);
          });

          const rankCounters = {};
          rows = sorted.map((item, idx) => {
            const grpKey = groupBy === 'gender' ? item.gender : (groupBy === 'age_category' ? item.age_category : 'all');
            rankCounters[grpKey] = (rankCounters[grpKey] || 0) + 1;
            const totalMedals = item.gold_count + item.silver_count + item.bronze_count;
            const evCount = item.eventsSet.size;
            return {
              position_rank: rankCounters[grpKey],
              team_name: item.team_name,
              team_code: item.team_code,
              sport_name: item.sport_name,
              gender: item.gender,
              age_category: item.age_category,
              events_entered: evCount,
              played: evCount,
              won: item.gold_count,
              drawn: 0,
              lost: Math.max(0, evCount - totalMedals),
              gold_count: item.gold_count,
              silver_count: item.silver_count,
              bronze_count: item.bronze_count,
              total_medals: totalMedals,
              total_points: item.total_points
            };
          });
        }
      }

      // Standard aggregate standings (or fallback if breakdown had 0 rows)
      if (rows.length === 0) {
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
            COALESCE(m.events_entered, 0) as events_entered,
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
              COUNT(DISTINCT ar.event_id) as events_entered,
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
          ORDER BY (COALESCE(fx.league_points, 0) + COALESCE(m.athletics_points, 0)) DESC, m.gold_count DESC, m.silver_count DESC, t.name ASC
        `;

        const result = await query(sql, [req.orgId]);
        let rank = 1;
        rows = result.rows
          .filter(r => !filters.teamId || filters.teamId === 'all' || String(r.team_id) === String(filters.teamId))
          .map(r => {
            const totalMedals = Number(r.gold_count) + Number(r.silver_count) + Number(r.bronze_count);
            const totalPoints = Number(r.league_points) + Number(r.athletics_points);
            const evEntered = Number(r.events_entered) || Number(r.played) || 0;
            return {
              position_rank: rank++,
              team_name: r.team_name,
              team_code: r.team_code || '',
              sport_name: 'Tournament Aggregate',
              gender: filters.gender && filters.gender !== 'all' ? String(filters.gender).toUpperCase() : 'All Genders',
              age_category: filters.ageCategory && filters.ageCategory !== 'all' ? filters.ageCategory : 'All Ages',
              events_entered: evEntered,
              played: Number(r.played) || evEntered,
              won: Number(r.won) || Number(r.gold_count),
              drawn: Number(r.drawn),
              lost: Number(r.lost),
              gold_count: Number(r.gold_count),
              silver_count: Number(r.silver_count),
              bronze_count: Number(r.bronze_count),
              total_medals: totalMedals,
              total_points: totalPoints
            };
          });
      }

    } else if (dataSource === 'rosters_athletes') {
      // 1. Query all placement/gala results (both named athletes AND house/team entries when athlete_name is null)
      const arSql = `
        SELECT 
          ar.id as result_id,
          ar.athlete_name,
          ar.team_id,
          ar.placement,
          ar.points,
          ar.status as result_status,
          ae.id as event_id,
          ae.name as event_name,
          ae.category,
          ae.status as event_status,
          ae.sport_id,
          s.name as sport_name,
          t.name as team_name,
          t.code as team_code
        FROM athletics_results ar
        JOIN athletics_events ae ON ar.event_id = ae.id
        JOIN sports s ON ae.sport_id = s.id
        JOIN teams t ON ar.team_id = t.id
        WHERE ae.organization_id = $1
        ORDER BY ae.id ASC, COALESCE(ar.placement, 999) ASC
      `;

      const arRes = await query(arSql, [req.orgId]);

      const filteredAr = arRes.rows.filter(r => {
        if (filters.sportId && filters.sportId !== 'all' && String(r.sport_id) !== String(filters.sportId)) return false;
        if (!matchesStatusFilter(r.event_status, filters.status)) return false;
        if (filters.teamId && filters.teamId !== 'all' && String(r.team_id) !== String(filters.teamId)) return false;
        const { gender, ageCategory } = parseCategoryMeta(r.category);
        if (!matchesGenderFilter(gender, r.category, filters.gender)) return false;
        if (!matchesAgeFilter(ageCategory, r.category, filters.ageCategory)) return false;
        return true;
      });

      if (filteredAr.length > 0) {
        const colKeys = Array.isArray(columns) ? columns.map(c => c.key) : [];
        const includeAgeInGroup =
          colKeys.includes('age_category') ||
          groupBy === 'age_category' ||
          Boolean(filters.ageCategory && filters.ageCategory !== 'all');

        const rosterMap = new Map();

        filteredAr.forEach(r => {
          const rawName = String(r.athlete_name || '').trim();
          const { gender, ageCategory } = parseCategoryMeta(r.category);
          const isNamed = rawName.length > 0;
          const ageBucket = includeAgeInGroup ? ageCategory : 'All Ages';

          const key = isNamed
            ? `named__${r.team_id}__${rawName.toLowerCase()}__${gender}__${ageBucket}`
            : `squad__${r.team_id}__${gender}__${ageBucket}`;

          const displayName = isNamed
            ? rawName
            : (includeAgeInGroup && ageCategory && ageCategory !== 'Open'
                ? `${r.team_name} (${gender} ${ageCategory})`
                : `${r.team_name} (${gender} Division)`);

          if (!rosterMap.has(key)) {
            rosterMap.set(key, {
              athlete_name: displayName,
              isNamed,
              team_name: r.team_name,
              team_code: r.team_code || '',
              sport_name: r.sport_name || '',
              gender,
              ageSet: new Set(),
              eventsSet: new Set(),
              total_events: 0,
              best_place: null,
              gold_count: 0,
              silver_count: 0,
              bronze_count: 0,
              total_points: 0
            });
          }

          const entry = rosterMap.get(key);
          if (ageCategory) entry.ageSet.add(ageCategory);
          if (r.event_name) entry.eventsSet.add(r.event_name);
          entry.total_events += 1;

          const place = Number(r.placement);
          if (place > 0) {
            if (entry.best_place === null || place < entry.best_place) {
              entry.best_place = place;
            }
            if (place === 1) entry.gold_count += 1;
            else if (place === 2) entry.silver_count += 1;
            else if (place === 3) entry.bronze_count += 1;
          }
          entry.total_points += Number(r.points) || 0;
        });

        const sortedEntries = Array.from(rosterMap.values()).sort((a, b) => {
          if (groupBy === 'gender' && a.gender !== b.gender) return a.gender.localeCompare(b.gender);
          if (b.total_points !== a.total_points) return b.total_points - a.total_points;
          if (b.gold_count !== a.gold_count) return b.gold_count - a.gold_count;
          if (b.silver_count !== a.silver_count) return b.silver_count - a.silver_count;
          if (b.total_events !== a.total_events) return b.total_events - a.total_events;
          return a.team_name.localeCompare(b.team_name);
        });

        let bib = 101;
        let rank = 1;
        rows = sortedEntries.slice(0, maxRows).map(item => {
          const evList = Array.from(item.eventsSet);
          const regEventsLabel = evList.length <= 4
            ? evList.join(', ')
            : `${evList.slice(0, 4).join(', ')} (+${evList.length - 4} more)`;
          const ageList = Array.from(item.ageSet);
          const ageLabel = ageList.length === 1 ? ageList[0] : (ageList.join(', ') || 'Open');
          const totalMedals = item.gold_count + item.silver_count + item.bronze_count;

          return {
            position_rank: rank++,
            bib_number: `#${bib++}`,
            athlete_name: item.athlete_name,
            team_name: item.team_name,
            team_code: item.team_code,
            sport_name: item.sport_name,
            gender: item.gender,
            age_category: ageLabel,
            registered_events: regEventsLabel || '-',
            total_events: item.total_events,
            best_place: item.best_place ? `${item.best_place}${getOrdinal(item.best_place)}` : '-',
            gold_count: item.gold_count,
            silver_count: item.silver_count,
            bronze_count: item.bronze_count,
            total_medals: totalMedals,
            total_points: item.total_points
          };
        });
      }

      // 2. Fallback to `players` table if no athletics_results exist
      if (rows.length === 0) {
        try {
          const playersRes = await query(`
            SELECT p.id, p.name as player_name, p.jersey_number, t.id as team_id, t.name as team_name, t.code as team_code
            FROM players p
            JOIN teams t ON p.team_id = t.id
            WHERE t.organization_id = $1
            ORDER BY t.name ASC, p.name ASC
          `, [req.orgId]);

          if (playersRes.rows.length > 0) {
            let bib = 101;
            let rank = 1;
            rows = playersRes.rows
              .filter(p => !filters.teamId || filters.teamId === 'all' || String(p.team_id) === String(filters.teamId))
              .slice(0, maxRows)
              .map(p => ({
                position_rank: rank++,
                bib_number: p.jersey_number ? `#${p.jersey_number}` : `#${bib++}`,
                athlete_name: p.player_name,
                team_name: p.team_name,
                team_code: p.team_code || '',
                gender: 'OPEN',
                age_category: 'Open',
                registered_events: 'Squad Member',
                total_events: 1,
                best_place: '-',
                gold_count: 0,
                silver_count: 0,
                bronze_count: 0,
                total_medals: 0,
                total_points: 0
              }));
          }
        } catch {}
      }

      // 3. Final fallback for pre-tournament workspaces (e.g. scheduled events & teams before results are entered)
      if (rows.length === 0) {
        const teamsRes = await query('SELECT id, name, code FROM teams WHERE organization_id = $1 ORDER BY name ASC', [req.orgId]);
        const evRes = await query('SELECT id, name, category FROM athletics_events WHERE organization_id = $1 ORDER BY id ASC', [req.orgId]);

        let bib = 101;
        let rank = 1;
        const genderDivisions = evRes.rows.length > 0
          ? Array.from(new Set(evRes.rows.map(e => parseCategoryMeta(e.category).gender)))
          : ['BOYS', 'GIRLS'];

        const fallbackRows = [];
        teamsRes.rows.forEach(t => {
          if (filters.teamId && filters.teamId !== 'all' && String(t.id) !== String(filters.teamId)) return;
          genderDivisions.forEach(g => {
            if (!matchesGenderFilter(g, g, filters.gender)) return;
            const matchingEvs = evRes.rows.filter(e => parseCategoryMeta(e.category).gender === g);
            const ages = Array.from(new Set(matchingEvs.map(e => parseCategoryMeta(e.category).ageCategory)));
            fallbackRows.push({
              position_rank: rank++,
              bib_number: `#${bib++}`,
              athlete_name: `${t.name} (${g} Squad)`,
              team_name: t.name,
              team_code: t.code || '',
              gender: g,
              age_category: ages.length > 0 ? ages.join(', ') : 'Open',
              registered_events: matchingEvs.length > 0 ? matchingEvs.slice(0, 3).map(e => e.name).join(', ') : 'All Scheduled Events',
              total_events: matchingEvs.length || evRes.rows.length || 0,
              best_place: 'Scheduled',
              gold_count: 0,
              silver_count: 0,
              bronze_count: 0,
              total_medals: 0,
              total_points: 0
            });
          });
        });
        rows = fallbackRows.slice(0, maxRows);
      }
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

export default router;
