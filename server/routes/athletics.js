import { Router } from 'express';
import { query } from '../db.js';
import { authMiddleware, requireScorekeeperOrAdmin } from '../middleware/auth.js';
import { notifyPlacementResults, checkAndNotifyLeaderChange } from '../services/notificationService.js';

const router = Router();

// GET /api/athletics/sports
router.get('/sports', async (req, res) => {
  try {
    const result = await query('SELECT * FROM sports WHERE organization_id = $1 AND scoring_type = \'placement\'', [req.orgId]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/athletics/events
router.get('/events', async (req, res) => {
  try {
    const eventsRes = await query(`
      SELECT ae.*, s.name as sport_name, v.name as venue_name
      FROM athletics_events ae
      JOIN sports s ON ae.sport_id = s.id
      LEFT JOIN venues v ON ae.venue_id = v.id
      WHERE ae.organization_id = $1 AND COALESCE(ae.is_archived, FALSE) = FALSE
      ORDER BY ae.scheduled_at ASC
    `, [req.orgId]);

    const resultsRes = await query(`
      SELECT ar.*, t.code as team_code, t.name as team_name, t.logo_url as team_logo, t.color as team_color
      FROM athletics_results ar
      JOIN teams t ON ar.team_id = t.id
      JOIN athletics_events ae ON ar.event_id = ae.id
      WHERE ae.organization_id = $1
      ORDER BY CASE WHEN ar.placement IS NULL THEN 999 ELSE ar.placement END ASC, ar.distance_m DESC NULLS LAST, ar.time_ms ASC NULLS LAST
    `, [req.orgId]);

    const resultsByEvent = {};
    resultsRes.rows.forEach(r => {
      if (!resultsByEvent[r.event_id]) {
        resultsByEvent[r.event_id] = [];
      }
      resultsByEvent[r.event_id].push(r);
    });

    const events = eventsRes.rows.map(e => ({
      ...e,
      results: resultsByEvent[e.id] || []
    }));

    res.json(events);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/athletics/individual-medals
// Returns medals won per individual, grouped by individual, by team/house, and by completed event
router.get('/individual-medals', async (req, res) => {
  try {
    const { sport, eventId, teamId, teamCode, category } = req.query;

    const params = [req.orgId];
    let filterSql = '';

    if (sport && sport !== 'All') {
      params.push(sport);
      filterSql += ` AND s.name = $${params.length}`;
    }
    if (eventId && eventId !== 'All' && eventId !== 'all') {
      params.push(eventId);
      filterSql += ` AND ae.id = $${params.length}`;
    }
    if (teamId && teamId !== 'All') {
      params.push(teamId);
      filterSql += ` AND t.id = $${params.length}`;
    }
    if (teamCode && teamCode !== 'All') {
      params.push(String(teamCode).toUpperCase());
      filterSql += ` AND UPPER(t.code) = $${params.length}`;
    }
    if (category && category !== 'All') {
      params.push(category);
      filterSql += ` AND ae.category = $${params.length}`;
    }

    const podiumRes = await query(`
      SELECT
        ar.id as result_id,
        ar.event_id,
        ar.team_id,
        ar.placement,
        ar.points,
        ar.time_ms,
        ar.distance_m,
        ar.tied,
        ar.status,
        ar.athlete_name,
        ar.notes,
        ae.name as event_name,
        ae.category,
        ae.scheduled_at,
        ae.status as event_status,
        s.name as sport_name,
        v.name as venue_name,
        t.code as team_code,
        t.name as team_name,
        t.color as team_color,
        t.logo_url as team_logo
      FROM athletics_results ar
      JOIN athletics_events ae ON ar.event_id = ae.id
      JOIN sports s ON ae.sport_id = s.id
      JOIN teams t ON ar.team_id = t.id
      LEFT JOIN venues v ON ae.venue_id = v.id
      WHERE ae.organization_id = $1
        AND ae.status = 'completed'
        AND (ar.status IS NULL OR UPPER(ar.status) = 'OK')
        AND ar.placement IN (1, 2, 3)
        ${filterSql}
      ORDER BY ae.scheduled_at DESC NULLS LAST, ae.id DESC, ar.placement ASC
    `, params);

    const individualMap = new Map();
    const teamMap = new Map();
    const eventMap = new Map();

    for (const row of podiumRes.rows) {
      const place = Number(row.placement);
      const pts = Number(row.points) || 0;
      const rawName = (row.athlete_name || '').trim();
      const isUnnamed = rawName.length === 0;
      const displayName = isUnnamed
        ? `Unnamed Competitor (${row.team_name || row.team_code})`
        : rawName;

      const indKey = isUnnamed
        ? `unnamed:${row.result_id}`
        : `named:${row.team_id}:${rawName.toLowerCase()}`;

      const medalLabel = place === 1 ? 'Gold' : place === 2 ? 'Silver' : 'Bronze';

      const eventRecord = {
        result_id: row.result_id,
        event_id: row.event_id,
        event_name: row.event_name,
        category: row.category || null,
        sport_name: row.sport_name,
        venue_name: row.venue_name || null,
        scheduled_at: row.scheduled_at,
        placement: place,
        medal: medalLabel,
        tied: !!row.tied,
        time_ms: row.time_ms,
        distance_m: row.distance_m != null ? Number(row.distance_m) : null,
        points: pts
      };

      // 1. Aggregate per individual
      if (!individualMap.has(indKey)) {
        individualMap.set(indKey, {
          key: indKey,
          athlete_name: displayName,
          is_unnamed: isUnnamed,
          team_id: row.team_id,
          team_code: row.team_code,
          team_name: row.team_name,
          team_color: row.team_color,
          team_logo: row.team_logo,
          categories: [],
          sports: [],
          gold: 0,
          silver: 0,
          bronze: 0,
          total_medals: 0,
          total_points: 0,
          events: []
        });
      }
      const ind = individualMap.get(indKey);
      if (place === 1) ind.gold += 1;
      else if (place === 2) ind.silver += 1;
      else if (place === 3) ind.bronze += 1;
      ind.total_medals += 1;
      ind.total_points += pts;
      if (row.category && !ind.categories.includes(row.category)) {
        ind.categories.push(row.category);
      }
      if (row.sport_name && !ind.sports.includes(row.sport_name)) {
        ind.sports.push(row.sport_name);
      }
      ind.events.push(eventRecord);

      // 2. Aggregate per team (for awarding individual medals to the various teams)
      if (!teamMap.has(row.team_id)) {
        teamMap.set(row.team_id, {
          team_id: row.team_id,
          team_code: row.team_code,
          team_name: row.team_name,
          team_color: row.team_color,
          team_logo: row.team_logo,
          gold: 0,
          silver: 0,
          bronze: 0,
          total_medals: 0,
          total_points: 0,
          medalistKeys: new Set()
        });
      }
      const tm = teamMap.get(row.team_id);
      if (place === 1) tm.gold += 1;
      else if (place === 2) tm.silver += 1;
      else if (place === 3) tm.bronze += 1;
      tm.total_medals += 1;
      tm.total_points += pts;
      tm.medalistKeys.add(indKey);

      // 3. Aggregate per event (for immediate post-event ceremony presentation)
      if (!eventMap.has(row.event_id)) {
        eventMap.set(row.event_id, {
          event_id: row.event_id,
          event_name: row.event_name,
          category: row.category || null,
          sport_name: row.sport_name,
          venue_name: row.venue_name || null,
          scheduled_at: row.scheduled_at,
          podium: []
        });
      }
      eventMap.get(row.event_id).podium.push({
        placement: place,
        medal: medalLabel,
        tied: !!row.tied,
        athlete_name: displayName,
        is_unnamed: isUnnamed,
        team_id: row.team_id,
        team_code: row.team_code,
        team_name: row.team_name,
        team_color: row.team_color,
        team_logo: row.team_logo,
        time_ms: row.time_ms,
        distance_m: row.distance_m != null ? Number(row.distance_m) : null,
        points: pts
      });
    }

    const sortMedalists = (a, b) => {
      if (b.gold !== a.gold) return b.gold - a.gold;
      if (b.silver !== a.silver) return b.silver - a.silver;
      if (b.bronze !== a.bronze) return b.bronze - a.bronze;
      if (b.total_points !== a.total_points) return b.total_points - a.total_points;
      if (a.is_unnamed !== b.is_unnamed) return a.is_unnamed ? 1 : -1;
      return a.athlete_name.localeCompare(b.athlete_name);
    };

    const individuals = Array.from(individualMap.values()).sort(sortMedalists);

    const byTeam = Array.from(teamMap.values())
      .map(tm => ({
        team_id: tm.team_id,
        team_code: tm.team_code,
        team_name: tm.team_name,
        team_color: tm.team_color,
        team_logo: tm.team_logo,
        gold: tm.gold,
        silver: tm.silver,
        bronze: tm.bronze,
        total_medals: tm.total_medals,
        total_points: tm.total_points,
        medalists: Array.from(tm.medalistKeys)
          .map(k => individualMap.get(k))
          .filter(Boolean)
          .sort(sortMedalists)
      }))
      .sort((a, b) => {
        if (b.gold !== a.gold) return b.gold - a.gold;
        if (b.silver !== a.silver) return b.silver - a.silver;
        if (b.bronze !== a.bronze) return b.bronze - a.bronze;
        if (b.total_medals !== a.total_medals) return b.total_medals - a.total_medals;
        return (a.team_name || '').localeCompare(b.team_name || '');
      });

    const byEvent = Array.from(eventMap.values());

    res.json({
      summary: {
        total_individuals: individuals.length,
        total_gold: individuals.reduce((s, i) => s + i.gold, 0),
        total_silver: individuals.reduce((s, i) => s + i.silver, 0),
        total_bronze: individuals.reduce((s, i) => s + i.bronze, 0),
        total_medals: individuals.reduce((s, i) => s + i.total_medals, 0),
        completed_events_with_medals: byEvent.length
      },
      individuals,
      byTeam,
      byEvent
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/athletics/events (Admin/Scorekeeper)
router.post('/events', authMiddleware, requireScorekeeperOrAdmin, async (req, res) => {
  try {
    const { name, category, sport_id, venue_id, scheduled_at, duration_minutes, is_relay } = req.body;

    if (!name || !sport_id || !venue_id) {
      return res.status(400).json({ error: 'Name, sport_id, and venue_id are required' });
    }

    const determinedRelay = is_relay !== undefined
      ? Boolean(is_relay)
      : Boolean(/relay|4x[0-9]+/i.test(name));

    const result = await query(`
      INSERT INTO athletics_events (organization_id, sport_id, venue_id, name, category, scheduled_at, duration_minutes, is_relay)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
    `, [req.orgId, sport_id, venue_id, name, category, scheduled_at, duration_minutes || 4, determinedRelay]);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/athletics/events/:id (Admin/Scorekeeper)
router.put('/events/:id', authMiddleware, requireScorekeeperOrAdmin, async (req, res) => {
  try {
    const { name, category, sport_id, venue_id, scheduled_at, duration_minutes, status, is_relay } = req.body;
    const eventId = req.params.id;

    if (!name || !sport_id || !venue_id) {
      return res.status(400).json({ error: 'Name, sport_id, and venue_id are required' });
    }

    const determinedRelay = is_relay !== undefined
      ? Boolean(is_relay)
      : Boolean(/relay|4x[0-9]+/i.test(name));

    const result = await query(`
      UPDATE athletics_events
      SET name = $1, category = $2, sport_id = $3, venue_id = $4, scheduled_at = $5, duration_minutes = $6, status = $7, is_relay = $8
      WHERE id = $9 AND organization_id = $10
      RETURNING *
    `, [name, category, sport_id, venue_id, scheduled_at, duration_minutes, status || 'upcoming', determinedRelay, eventId, req.orgId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Event not found' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/athletics/events/:id (Admin/Scorekeeper)
router.delete('/events/:id', authMiddleware, requireScorekeeperOrAdmin, async (req, res) => {
  try {
    const eventId = req.params.id;

    const result = await query(`
      DELETE FROM athletics_events
      WHERE id = $1 AND organization_id = $2
      RETURNING *
    `, [eventId, req.orgId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Event not found' });
    }

    res.json({ success: true, message: 'Event deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/athletics/events/:id/results
router.get('/events/:id/results', async (req, res) => {
  try {
    const eventId = req.params.id;

    const result = await query(`
      SELECT ar.*, t.code as team_code, t.name as team_name, t.logo_url as team_logo, t.color as team_color
      FROM athletics_results ar
      JOIN teams t ON ar.team_id = t.id
      JOIN athletics_events ae ON ar.event_id = ae.id
      WHERE ar.event_id = $1 AND ae.organization_id = $2
      ORDER BY CASE WHEN ar.placement IS NULL THEN 999 ELSE ar.placement END ASC, ar.distance_m DESC NULLS LAST, ar.time_ms ASC NULLS LAST
    `, [eventId, req.orgId]);

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const pendingAthletics = new Map();

// POST /api/athletics/events/:id/results (Admin/Scorekeeper)
router.post('/events/:id/results', authMiddleware, requireScorekeeperOrAdmin, async (req, res) => {
  const { results } = req.body; // array of { teamId, placement, timeMs }
  const eventId = req.params.id;

  if (!Array.isArray(results)) {
    return res.status(400).json({ error: 'results (array) is required' });
  }

  // Hash / cache key of results placements array
  const key = `athletics:${eventId}:${JSON.stringify(results)}`;

  if (pendingAthletics.has(key)) {
    console.log('[Idempotency] Duplicate athletics results request, sharing promise for key:', key);
    try {
      const result = await pendingAthletics.get(key);
      return res.json(result);
    } catch (err) {
      const code = err.message === 'Event not found' ? 404 :
                   (err.message.includes('Points allocation') || err.message.includes('configured') ? 400 : 500);
      return res.status(code).json({ error: err.message });
    }
  }

  const promise = (async () => {
    // Verify event exists and belongs to organization
    const eventRes = await query('SELECT * FROM athletics_events WHERE id = $1 AND organization_id = $2', [eventId, req.orgId]);
    if (eventRes.rows.length === 0) {
      throw new Error('Event not found');
    }
    const currentEvent = eventRes.rows[0];
    const isRelay = Boolean(currentEvent.is_relay || /relay|4x[0-9]+/i.test(currentEvent.name));

    // Verify points allocation is configured in settings
    const pointsSettingRes = await query(
      "SELECT key, value FROM settings WHERE organization_id = $1 AND key IN ('points_allocation', 'relay_points_allocation')",
      [req.orgId]
    );

    let standardPointMap = null;
    let relayPointMap = null;
    pointsSettingRes.rows.forEach(r => {
      try {
        if (r.key === 'points_allocation') standardPointMap = JSON.parse(r.value);
        if (r.key === 'relay_points_allocation') relayPointMap = JSON.parse(r.value);
      } catch (e) {
        console.error('Error parsing points setting:', r.key, e);
      }
    });

    const isRelayScaleActive = isRelay && relayPointMap && Object.keys(relayPointMap).length > 0;
    const pointMap = isRelayScaleActive ? relayPointMap : standardPointMap;
    const scaleName = isRelayScaleActive ? 'Relay Points Allocation' : 'Points Allocation';

    if (!pointMap || Object.keys(pointMap).length === 0) {
      throw new Error('Points allocation has not been configured by the workspace administrator. Please configure it in Settings first.');
    }

    // Delete existing results for this event
    await query('DELETE FROM athletics_results WHERE event_id = $1', [eventId]);

    // Insert new results
    for (const r of results) {
      let pts = 0;
      const status = r.status || 'OK';
      const isOk = status === 'OK';

      if (isOk && r.placement) {
        if (pointMap[r.placement] !== undefined) {
          pts = Number(pointMap[r.placement]);
        } else if (pointMap[String(r.placement)] !== undefined) {
          pts = Number(pointMap[String(r.placement)]);
        }

        if (pts === null || isNaN(pts)) {
          throw new Error(`Points allocation for Position ${r.placement} has not been configured in Settings (${scaleName}). Please configure all necessary positions before logging results.`);
        }
      }

      await query(`
        INSERT INTO athletics_results (event_id, team_id, placement, points, time_ms, distance_m, tied, status, athlete_name, notes)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `, [
        eventId, 
        r.teamId, 
        isOk ? r.placement : null, 
        pts, 
        r.timeMs || null, 
        (r.distanceM != null ? r.distanceM : (r.distance_m != null ? r.distance_m : null)), 
        !!r.tied, 
        status,
        (r.athleteName || r.athlete_name || '').trim() || null,
        (r.notes || r.infractionReason || '').trim() || null
      ]);
    }

    // Update event status to completed
    await query('UPDATE athletics_events SET status = \'completed\' WHERE id = $1', [eventId]);

    // Format time helper (mm:ss.ss or ss.ss)
    const formatTime = (ms) => {
      if (ms == null) return null;
      const num = Number(ms);
      if (isNaN(num)) return null;
      const totalSeconds = Math.floor(num / 1000);
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = totalSeconds % 60;
      const hundredths = Math.floor((num % 1000) / 10);
      return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${hundredths.toString().padStart(2, '0')}`;
    };

    // Format distance helper (e.g. 6.45m or 1.85m)
    const formatDistance = (dist) => {
      if (dist == null) return null;
      const num = Number(dist);
      if (isNaN(num)) return null;
      return `${num.toFixed(2)}m`;
    };

    // Fetch full event metadata & sport info
    const fullEventRes = await query(`
      SELECT ae.*, s.name as sport_name, s.scoring_type as scoring_type, v.name as venue_name
      FROM athletics_events ae
      JOIN sports s ON ae.sport_id = s.id
      LEFT JOIN venues v ON ae.venue_id = v.id
      WHERE ae.id = $1 AND ae.organization_id = $2
    `, [eventId, req.orgId]);
    const eventInfo = fullEventRes.rows[0] || eventRes.rows[0];

    // Fetch team results with team names, codes, colors
    const resultsDetailsRes = await query(`
      SELECT ar.*, t.code as team_code, t.name as team_name, t.logo_url as team_logo, t.color as team_color
      FROM athletics_results ar
      JOIN teams t ON ar.team_id = t.id
      WHERE ar.event_id = $1
      ORDER BY CASE WHEN ar.placement IS NULL THEN 999 ELSE ar.placement END ASC, ar.distance_m DESC NULLS LAST, ar.time_ms ASC NULLS LAST
    `, [eventId]);

    const formattedResults = resultsDetailsRes.rows.map(r => ({
      placement: r.placement,
      teamId: r.team_id,
      teamName: r.team_name,
      teamCode: r.team_code,
      teamColor: r.team_color,
      teamLogo: r.team_logo,
      athleteName: r.athlete_name,
      athlete_name: r.athlete_name,
      notes: r.notes,
      points: r.points,
      timeMs: r.time_ms,
      distanceM: r.distance_m != null ? Number(r.distance_m) : null,
      tied: r.tied || false,
      status: r.status || 'OK',
      timeFormatted: formatTime(r.time_ms),
      distanceFormatted: formatDistance(r.distance_m)
    }));

    const latestResultPayload = {
      eventId: eventInfo.id,
      eventName: eventInfo.name,
      category: eventInfo.category,
      sportName: eventInfo.sport_name || 'Athletics',
      scoringType: eventInfo.scoring_type || 'placement',
      venueName: eventInfo.venue_name || 'Main Track',
      publishedAt: new Date().toISOString(),
      results: formattedResults
    };

    // Store in settings table for persistence across spectator page reloads
    try {
      await query(`
        INSERT INTO settings (organization_id, key, value)
        VALUES ($1, 'latest_event_result', $2)
        ON CONFLICT (organization_id, key)
        DO UPDATE SET value = $2
      `, [req.orgId, JSON.stringify(latestResultPayload)]);
    } catch (dbErr) {
      console.error('Failed to persist latest_event_result in settings:', dbErr);
    }

    // Broadcast update via Socket.io if available
    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('eventResultsPublished', latestResultPayload);
      if (req.orgSlug) {
        req.io.to(`tenant-${req.orgSlug}`).emit('eventResultsPublished', latestResultPayload);
      }
      req.io.to(`tenant-${req.orgId}`).emit('score-updated', { eventId, status: 'completed' });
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
    notifyPlacementResults({
      orgId: req.orgId,
      orgSlug: req.orgSlug,
      eventInfo,
      results: formattedResults
    }).catch(err => console.error('[Push Service] Athletics results notification error:', err));

    checkAndNotifyLeaderChange({
      orgId: req.orgId,
      orgSlug: req.orgSlug
    }).catch(err => console.error('[Push Service] Leader check error:', err));

    return { success: true, message: 'Results saved successfully', latestResult: latestResultPayload };
  })();

  pendingAthletics.set(key, promise);

  try {
    const result = await promise;
    res.json(result);
  } catch (err) {
    const code = err.message === 'Event not found' ? 404 :
                 (err.message.includes('Points allocation') || err.message.includes('configured') ? 400 : 500);
    res.status(code).json({ error: err.message });
  } finally {
    // Automatically clean up the map entry after 10 seconds
    setTimeout(() => {
      pendingAthletics.delete(key);
    }, 10000);
  }
});

// GET /api/athletics/latest-result
router.get('/latest-result', async (req, res) => {
  try {
    const result = await query(
      "SELECT value FROM settings WHERE organization_id = $1 AND key = 'latest_event_result'",
      [req.orgId]
    );

    if (result.rows.length === 0 || !result.rows[0].value) {
      return res.json({ latestResult: null });
    }

    let parsed = null;
    try {
      parsed = JSON.parse(result.rows[0].value);
    } catch (err) {
      console.error('Error parsing latest_event_result JSON:', err);
    }

    res.json({ latestResult: parsed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
