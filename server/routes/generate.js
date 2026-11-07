import { Router } from 'express';
import { query } from '../db.js';
import { generateSchedule, generateAthleticsSchedule, generateMultiSportSchedule } from '../lib/scheduler.js';
import { authMiddleware } from '../middleware/auth.js';
import { detectConflicts } from '../lib/conflictDetector.js';
import { classifySport, classifyVenue } from '../lib/sportClassifier.js';

const router = Router();

async function getOrCreateTeam(orgId, identifier) {
  const cleanId = identifier.trim();
  if (!cleanId) return null;

  // 1. Try to find by code (exact match, uppercase) or name (case-insensitive)
  const exactRes = await query(
    'SELECT id, code, name, color FROM teams WHERE (UPPER(code) = $1 OR UPPER(name) = $2) AND organization_id = $3',
    [cleanId.toUpperCase(), cleanId.toUpperCase(), orgId]
  );

  if (exactRes.rows.length > 0) {
    return exactRes.rows[0];
  }

  // 2. If not found, create a new one!
  let code = '';
  let name = '';

  if (cleanId.length <= 3) {
    code = cleanId.toUpperCase();
    name = cleanId;
  } else {
    // Generate a unique 3-letter code
    const baseCode = cleanId.replace(/[^a-zA-Z]/g, '').toUpperCase();
    let candidate = baseCode.slice(0, 3);
    
    if (candidate.length < 3) {
      candidate = (candidate + 'XXX').slice(0, 3);
    }

    let suffix = 1;
    let isUnique = false;
    while (!isUnique) {
      const checkRes = await query('SELECT id FROM teams WHERE code = $1 AND organization_id = $2', [candidate, orgId]);
      if (checkRes.rows.length === 0) {
        isUnique = true;
      } else {
        if (suffix < 10) {
          candidate = baseCode.slice(0, 2) + suffix;
        } else {
          candidate = Math.random().toString(36).substring(2, 5).toUpperCase();
        }
        suffix++;
      }
    }
    code = candidate;
    name = cleanId;
  }

  const colors = [
    '#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c', 
    '#0891b2', '#ec4899', '#eab308', '#14b8a6', '#6366f1'
  ];
  const color = colors[Math.floor(Math.random() * colors.length)];

  const insertRes = await query(
    'INSERT INTO teams (organization_id, code, name, color) VALUES ($1, $2, $3, $4) RETURNING id, code, name, color',
    [orgId, code, name, color]
  );
  
  return insertRes.rows[0];
}

/**
 * POST /api/generate
 * Body: {
 *   teams: ['ZAM', 'BAR', 'HAL', 'SHA', 'TEH', 'TOW'],
 *   sport: 'Basketball',
 *   startDate: '2026-08-01T09:48:00',
 *   durationMinutes: 10,
 *   breakMinutes: 0,
 *   format: 'single', // 'single', 'double', 'group'
 *   venues: ['BB Court'],
 *   concurrent: 1,
 *   saveToDb: false // if true, inserts into fixtures table
 * }
 */
router.post('/', authMiddleware, async (req, res) => {
  try {
    const {
      teams,
      sport,
      startDate,
      durationMinutes = 10,
      breakMinutes = 0,
      format = 'single',
      venues,
      concurrent = 1,
      groups = null,
      saveToDb = false,
      saveCustom = false,
      fixtures: customFixtures
    } = req.body;

    if (saveCustom && customFixtures && Array.isArray(customFixtures)) {
      if (!sport) return res.status(400).json({ error: 'Sport name required' });
      
      // Get or create sport ID
      let sportRes = await query('SELECT id, scoring_type, scoring_system, scoring_rules FROM sports WHERE name = $1 AND organization_id = $2', [sport, req.orgId]);
      if (sportRes.rows.length === 0) {
        const profile = classifySport(sport);
        sportRes = await query(
          "INSERT INTO sports (organization_id, name, scoring_type, scoring_system, scoring_rules, win_points, draw_points) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, scoring_type, scoring_system, scoring_rules",
          [req.orgId, sport, profile.scoring_type, profile.scoring_system, JSON.stringify(profile.scoring_rules), profile.scoring_rules.win_points || 3, profile.scoring_rules.draw_points || 1]
        );
      }
      const sportId = sportRes.rows[0].id;
      const scoringType = sportRes.rows[0].scoring_type;

      for (const item of customFixtures) {
        const itemSportId = item.sport_id || sportId;
        const isAthletic = item.is_athletics || item.category !== undefined || scoringType === 'placement' || format === 'placement';
        if (isAthletic) {
          const evName = item.name || item.team_a_name;
          const isRelay = item.is_relay !== undefined ? Boolean(item.is_relay) : Boolean(/relay|4x[0-9]+/i.test(evName));
          await query(`
            INSERT INTO athletics_events (organization_id, sport_id, venue_id, name, category, scheduled_at, duration_minutes, status, is_relay)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          `, [req.orgId, itemSportId, item.venue_id, evName, item.category || 'Open', item.scheduled_at, item.duration || 15, item.status || 'upcoming', isRelay]);
        } else {
          await query(`
            INSERT INTO fixtures (organization_id, sport_id, venue_id, round, team_a_id, team_b_id, scheduled_at, duration_minutes, status, notes, score_details)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
          `, [req.orgId, itemSportId, item.venue_id, item.round, item.team_a_id, item.team_b_id, item.scheduled_at, item.duration || 10, item.status || 'upcoming', item.notes, item.score_details ? JSON.stringify(item.score_details) : null]);
        }
      }

      return res.json({
        success: true,
        count: customFixtures.length,
        message: 'Custom edited fixtures saved successfully!'
      });
    }

    if (!sport) return res.status(400).json({ error: 'Sport name required' });
    if (!startDate) return res.status(400).json({ error: 'Start date required' });
    if (!venues || !Array.isArray(venues) || venues.length === 0) {
      return res.status(400).json({ error: 'At least 1 venue required' });
    }

    // Get sport ID (auto-create missing with auto-detected ruleset)
    let sportRes = await query('SELECT id, win_points, draw_points, scoring_type, scoring_system, scoring_rules FROM sports WHERE name = $1 AND organization_id = $2', [sport, req.orgId]);
    if (sportRes.rows.length === 0) {
      if (req.user?.role !== 'superadmin') {
        const maxSports = req.orgInfo?.max_sports || 10;
        const countRes = await query('SELECT COUNT(*)::int as count FROM sports WHERE organization_id = $1', [req.orgId]);
        const currentCount = countRes.rows[0]?.count || 0;
        if (currentCount >= maxSports) {
          return res.status(403).json({
            error: `Workspace sport quota reached (${currentCount}/${maxSports} sports). Upgrade quota in Superadmin to add new sport "${sport}".`,
            code: 'QUOTA_EXCEEDED_SPORTS',
            limit: maxSports,
            current: currentCount
          });
        }
      }

      const profile = classifySport(sport);
      sportRes = await query(
        "INSERT INTO sports (organization_id, name, scoring_type, scoring_system, scoring_rules, win_points, draw_points) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, win_points, draw_points, scoring_type, scoring_system, scoring_rules",
        [req.orgId, sport, profile.scoring_type, profile.scoring_system, JSON.stringify(profile.scoring_rules), profile.scoring_rules.win_points || 3, profile.scoring_rules.draw_points || 1]
      );
    }
    const sportId = sportRes.rows[0].id;
    const scoringType = sportRes.rows[0].scoring_type;
    console.log('GENERATE DIAGNOSTICS:', { sport, format, orgId: req.orgId, scoringType, sportId, body: req.body });

    if (scoringType === 'placement' || format === 'placement') {
      const { events, categories, genders, ageGroups, teams, eventConfigs } = req.body;
      if (!events || !Array.isArray(events) || events.length === 0) {
        return res.status(400).json({ error: 'At least 1 event required' });
      }

      const hasGenders = (genders && Array.isArray(genders) && genders.length > 0) || (eventConfigs && Object.keys(eventConfigs).length > 0);
      const hasAgeGroups = (ageGroups && Array.isArray(ageGroups) && ageGroups.length > 0) || (eventConfigs && Object.keys(eventConfigs).length > 0) || events.some(e => typeof e === 'object' && e?.ageGroups?.length > 0);
      const hasCategories = categories && Array.isArray(categories) && categories.length > 0;

      if (!hasCategories && (!hasGenders || !hasAgeGroups)) {
        return res.status(400).json({ error: 'Please specify Genders and Age Groups (or Categories) for athletics events' });
      }

      const concurrentNum = parseInt(concurrent) || 1;
      if (concurrentNum > venues.length) {
        return res.status(400).json({ error: `Events Per Round (${concurrentNum}) cannot exceed the number of venues (${venues.length}).` });
      }

      // Resolve all input team names/codes to team database objects (creating them if missing)
      if (teams && Array.isArray(teams)) {
        for (const input of teams) {
          await getOrCreateTeam(req.orgId, input);
        }
      }

      // Get venue IDs (auto-create missing with auto-detected discipline type)
      const venueIds = [];
      for (const venueName of venues) {
        let vRes = await query('SELECT id, name, type, supported_disciplines FROM venues WHERE name = $1 AND organization_id = $2', [venueName, req.orgId]);
        if (vRes.rows.length === 0) {
          const detectedType = classifyVenue(venueName)[0] || 'court';
          vRes = await query('INSERT INTO venues (organization_id, name, type, supported_disciplines) VALUES ($1, $2, $3, $4) RETURNING id, name, type, supported_disciplines', [req.orgId, venueName, detectedType, [detectedType]]);
        }
        venueIds.push(vRes.rows[0]);
      }

      // Generate dual-stream athletics schedule
      const schedule = generateAthleticsSchedule({
        events,
        categories,
        genders,
        ageGroups,
        eventConfigs: eventConfigs || {},
        startDate,
        durationMinutes,
        breakMinutes,
        venues: venueIds,
        concurrent: concurrentNum,
        sport: sport
      });

      // Build response events
      const generatedEvents = schedule.map((item, idx) => {
        const venueObj = venueIds.find(v => v.name === item.venue || v.id === item.venue?.id || v.name === item.venue?.name);
        return {
          id: `gen-${idx}`,
          round: item.round,
          name: item.name,
          category: item.category,
          venue: typeof item.venue === 'object' ? item.venue.name : item.venue,
          venue_id: venueObj?.id,
          sport: sport,
          sport_id: sportId,
          discipline: item.discipline,
          scheduled_at: item.startTime,
          end_time: item.endTime,
          duration: item.duration,
          status: 'upcoming'
        };
      });

      // Fetch existing athletics events to check for conflicts
      const existingRes = await query(`
        SELECT ae.id, ae.scheduled_at, ae.duration_minutes, ae.venue_id,
          v.name as venue_name, s.name as sport_name
        FROM athletics_events ae
        LEFT JOIN venues v ON ae.venue_id = v.id
        LEFT JOIN sports s ON ae.sport_id = s.id
        WHERE ae.organization_id = $1
      `, [req.orgId]);

      // Detect venue conflicts
      const allEvents = [...existingRes.rows, ...generatedEvents];
      const allConflicts = detectConflicts(allEvents);
      const isGenerated = (m) => typeof m?.id === 'string' && m.id.startsWith('gen-');
      const warnings = allConflicts
        .filter(c => isGenerated(c.matchA) || isGenerated(c.matchB))
        .map(c => c.message);

      // Save to database if requested
      if (saveToDb) {
        for (const e of generatedEvents) {
          const isRelay = e.is_relay !== undefined ? Boolean(e.is_relay) : Boolean(/relay|4x[0-9]+/i.test(e.name));
          await query(`
            INSERT INTO athletics_events (organization_id, sport_id, venue_id, name, category, scheduled_at, duration_minutes, status, is_relay)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          `, [req.orgId, e.sport_id, e.venue_id, e.name, e.category, e.scheduled_at, e.duration, e.status, isRelay]);
        }
      }

      return res.json({
        success: true,
        count: generatedEvents.length,
        fixtures: generatedEvents.map(e => ({
          ...e,
          team_a_name: `${e.name} (${e.category})`,
          team_b_name: 'All Teams compete',
          team_a_color: '#f59e0b',
          team_b_color: '#6b7280'
        })),
        warnings,
        summary: {
          events: events.length,
          genders: genders?.length || 0,
          ageGroups: ageGroups?.length || 0,
          categories: categories?.length || 0,
          sport,
          format: 'placement',
          totalMatches: generatedEvents.length,
          estimatedEnd: generatedEvents[generatedEvents.length - 1]?.end_time,
          savedToDb: saveToDb
        }
      });
    }

    // Points-based sports logic
    if (!teams || !Array.isArray(teams) || teams.length < 2) {
      return res.status(400).json({ error: 'At least 2 teams required' });
    }

    const concurrentNum = parseInt(concurrent) || 1;
    if (concurrentNum > venues.length) {
      return res.status(400).json({ error: `Matches Per Round (${concurrentNum}) cannot exceed the number of venues (${venues.length}).` });
    }
    if (concurrentNum * 2 > teams.length) {
      return res.status(400).json({ error: `Matches Per Round (${concurrentNum}) requires at least ${concurrentNum * 2} active teams, but only ${teams.length} team(s) were provided.` });
    }

    // Get venue IDs (auto-create missing with auto-detected discipline type)
    const venueIds = [];
    for (const venueName of venues) {
      let vRes = await query('SELECT id, name, type, supported_disciplines FROM venues WHERE name = $1 AND organization_id = $2', [venueName, req.orgId]);
      if (vRes.rows.length === 0) {
        const detectedType = classifyVenue(venueName)[0] || 'court';
        vRes = await query('INSERT INTO venues (organization_id, name, type, supported_disciplines) VALUES ($1, $2, $3, $4) RETURNING id, name, type, supported_disciplines', [req.orgId, venueName, detectedType, [detectedType]]);
      }
      venueIds.push(vRes.rows[0]);
    }

    // Resolve all input team names/codes to team database objects (creating them if missing)
    const teamMap = {}; // Maps input string -> team object
    const allTeamInputs = groups ? groups.flat() : teams;

    // Check team quota before auto-creating teams
    if (req.user?.role !== 'superadmin') {
      const maxTeams = req.orgInfo?.max_teams || 20;
      const currentRes = await query('SELECT COUNT(*)::int as count FROM teams WHERE organization_id = $1', [req.orgId]);
      const currentCount = currentRes.rows[0]?.count || 0;

      let newTeamsCount = 0;
      for (const input of allTeamInputs) {
        const cleanId = (input || '').trim();
        if (!cleanId) continue;
        const existsRes = await query(
          'SELECT id FROM teams WHERE (UPPER(code) = $1 OR UPPER(name) = $2) AND organization_id = $3',
          [cleanId.toUpperCase(), cleanId.toUpperCase(), req.orgId]
        );
        if (existsRes.rows.length === 0) {
          newTeamsCount++;
        }
      }

      if (currentCount + newTeamsCount > maxTeams) {
        return res.status(403).json({
          error: `Generating this schedule would exceed your workspace team limit. Currently have ${currentCount} teams, attempting to create ${newTeamsCount} new teams (limit: ${maxTeams}).`,
          code: 'QUOTA_EXCEEDED_TEAMS',
          limit: maxTeams,
          current: currentCount,
          required: currentCount + newTeamsCount
        });
      }
    }

    for (const input of allTeamInputs) {
      const teamObj = await getOrCreateTeam(req.orgId, input);
      teamMap[input] = teamObj;
    }

    // Map scheduler input to use unique codes
    const teamsForScheduler = teams.map(t => teamMap[t].code);
    const groupsForScheduler = groups ? groups.map(group => group.map(t => teamMap[t].code)) : null;

    // Generate schedule
    const schedule = generateSchedule({
      teams: teamsForScheduler,
      startDate,
      durationMinutes,
      breakMinutes,
      format,
      venues: venueIds.map(v => v.name),
      concurrent,
      groups: groupsForScheduler
    });

    // Create a map from code to team object to look up by match.pair codes
    const teamByCode = {};
    Object.values(teamMap).forEach(t => {
      teamByCode[t.code] = t;
    });

    // Build response fixtures
    const fixtures = schedule.map((match, idx) => {
      // For playoff brackets, future-round teams may be null until previous round is played
      const teamA = match.pair[0] ? teamByCode[match.pair[0]] : null;
      const teamB = match.pair[1] ? teamByCode[match.pair[1]] : null;
      return {
        id: `gen-${idx}`,
        round: match.round,
        venue: match.venue,
        venue_id: venueIds.find(v => v.name === match.venue)?.id,
        sport: sport,
        sport_id: sportId,
        team_a: teamA?.code || null,
        team_a_name: teamA?.name || 'TBD',
        team_a_color: teamA?.color || '#6b7280',
        team_a_id: teamA?.id || null,
        team_b: teamB?.code || null,
        team_b_name: teamB?.name || 'TBD',
        team_b_color: teamB?.color || '#6b7280',
        team_b_id: teamB?.id || null,
        scheduled_at: match.startTime,
        end_time: match.endTime,
        duration: match.duration,
        status: 'upcoming',
        // Prefer playoff source notes over group stage group label
        notes: match.notes || match.group || null
      };
    });

    // Fetch existing fixtures from database to run overlap checks against
    const existingRes = await query(`
      SELECT f.id, f.scheduled_at, f.duration_minutes, f.venue_id, f.team_a_id, f.team_b_id,
        v.name as venue_name, s.name as sport_name,
        a.code as team_a_code, a.name as team_a_name,
        b.code as team_b_code, b.name as team_b_name
      FROM fixtures f
      JOIN venues v ON f.venue_id = v.id
      JOIN sports s ON f.sport_id = s.id
      JOIN teams a ON f.team_a_id = a.id
      JOIN teams b ON f.team_b_id = b.id
      WHERE f.organization_id = $1
    `, [req.orgId]);

    const allFixtures = [...existingRes.rows, ...fixtures];
    const allConflicts = detectConflicts(allFixtures);
    
    // Filter to only include conflicts involving the newly generated fixtures
    const isGenerated = (m) => typeof m?.id === 'string' && m.id.startsWith('gen-');
    const warnings = allConflicts
      .filter(c => isGenerated(c.matchA) || isGenerated(c.matchB))
      .map(c => c.message);

    // Optionally save to database
    if (saveToDb) {
      for (const f of fixtures) {
        await query(`
          INSERT INTO fixtures (organization_id, sport_id, venue_id, round, team_a_id, team_b_id, scheduled_at, duration_minutes, status, notes)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        `, [req.orgId, f.sport_id, f.venue_id, f.round, f.team_a_id, f.team_b_id, f.scheduled_at, f.duration, f.status, f.notes]);
      }
    }

    res.json({
      success: true,
      count: fixtures.length,
      fixtures,
      warnings,
      summary: {
        teams: teams.length,
        sport,
        format,
        totalMatches: fixtures.length,
        estimatedEnd: fixtures[fixtures.length - 1]?.end_time,
        savedToDb: saveToDb
      }
    });
  } catch (err) {
    console.error('Generate error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/generate/multi-sport
 * Generates coordinated multi-sport day fixtures across all disciplines
 */
router.post('/multi-sport', authMiddleware, async (req, res) => {
  try {
    const {
      sports: rawSports,
      venues: rawVenues,
      startDate,
      breakMinutes = 5,
      saveToDb = false,
      format = 'single',
      concurrent = 1
    } = req.body;

    if (!rawSports || !Array.isArray(rawSports) || rawSports.length === 0) {
      return res.status(400).json({ error: 'At least one sport must be configured.' });
    }
    if (!startDate) {
      return res.status(400).json({ error: 'Start date is required.' });
    }
    if (!rawVenues || !Array.isArray(rawVenues) || rawVenues.length === 0) {
      return res.status(400).json({ error: 'At least one venue is required.' });
    }

    // 1. Resolve / auto-create venues in DB with classification
    const venueObjects = [];
    for (const vName of rawVenues) {
      let vRes = await query(
        'SELECT id, name, type, supported_disciplines FROM venues WHERE name = $1 AND organization_id = $2',
        [vName, req.orgId]
      );
      if (vRes.rows.length === 0) {
        const detectedType = classifyVenue(vName)[0] || 'court';
        vRes = await query(
          'INSERT INTO venues (organization_id, name, type, supported_disciplines) VALUES ($1, $2, $3, $4) RETURNING id, name, type, supported_disciplines',
          [req.orgId, vName, detectedType, [detectedType]]
        );
      }
      venueObjects.push(vRes.rows[0]);
    }

    // 2. Resolve / auto-create sports and teams
    const preparedSports = [];
    for (const s of rawSports) {
      const sportName = (s.name || '').trim();
      if (!sportName) continue;

      let sportRes = await query(
        'SELECT id, name, win_points, draw_points, scoring_type, scoring_system, scoring_rules FROM sports WHERE name = $1 AND organization_id = $2',
        [sportName, req.orgId]
      );
      if (sportRes.rows.length === 0) {
        const profile = classifySport(sportName);
        sportRes = await query(
          'INSERT INTO sports (organization_id, name, scoring_type, scoring_system, scoring_rules, win_points, draw_points) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, name, win_points, draw_points, scoring_type, scoring_system, scoring_rules',
          [req.orgId, sportName, profile.scoring_type, profile.scoring_system, JSON.stringify(profile.scoring_rules), profile.scoring_rules.win_points || 3, profile.scoring_rules.draw_points || 1]
        );
      }
      const sportRow = sportRes.rows[0];

      // Resolve teams if present
      const teamObjects = [];
      if (s.teams && Array.isArray(s.teams)) {
        for (const tIdentifier of s.teams) {
          const tObj = await getOrCreateTeam(req.orgId, tIdentifier);
          if (tObj) teamObjects.push(tObj);
        }
      }

      preparedSports.push({
        ...s,
        name: sportRow.name,
        sportId: sportRow.id,
        scoring_system: sportRow.scoring_system,
        scoring_type: sportRow.scoring_type,
        format: s.format || format || 'single',
        concurrent: parseInt(s.concurrent) || parseInt(concurrent) || 1,
        teams: teamObjects.map(t => t.code),
        teamObjects
      });
    }

    // 3. Generate multi-sport schedule
    const schedule = generateMultiSportSchedule({
      sports: preparedSports,
      venues: venueObjects,
      startDate,
      breakMinutes,
      concurrent: parseInt(concurrent) || 1,
      format: format || 'single',
      avoidTeamClashes: true
    });

    // 4. Map scheduled items to unified fixture format
    const allFixtures = schedule.map((item, idx) => {
      const vName = typeof item.venue === 'object' ? item.venue.name : item.venue;
      const venueObj = venueObjects.find(v => v.name === vName);
      const sportObj = preparedSports.find(s => s.name === item.sport);

      if (item.is_athletics) {
        return {
          id: `gen-ms-${idx}`,
          round: item.round,
          name: item.name,
          category: item.category,
          venue: vName,
          venue_id: venueObj?.id,
          sport: item.sport,
          sport_id: sportObj?.sportId,
          discipline: item.discipline || 'track',
          scheduled_at: item.startTime,
          end_time: item.endTime,
          duration: item.duration,
          status: 'upcoming',
          is_athletics: true,
          team_a_name: `${item.name} (${item.category})`,
          team_b_name: 'All Teams Compete',
          team_a_color: '#f59e0b',
          team_b_color: '#6b7280'
        };
      }

      const teamA = sportObj?.teamObjects?.find(t => t.code === item.pair?.[0]);
      const teamB = sportObj?.teamObjects?.find(t => t.code === item.pair?.[1]);

      return {
        id: `gen-ms-${idx}`,
        round: item.round,
        venue: vName,
        venue_id: venueObj?.id,
        sport: item.sport,
        sport_id: sportObj?.sportId,
        discipline: item.discipline || 'pitch',
        team_a: teamA?.code || item.pair?.[0] || 'TBD',
        team_a_name: teamA?.name || item.pair?.[0] || 'TBD',
        team_a_color: teamA?.color || '#2563eb',
        team_a_id: teamA?.id || null,
        team_b: teamB?.code || item.pair?.[1] || 'TBD',
        team_b_name: teamB?.name || item.pair?.[1] || 'TBD',
        team_b_color: teamB?.color || '#dc2626',
        team_b_id: teamB?.id || null,
        scheduled_at: item.startTime,
        end_time: item.endTime,
        duration: item.duration,
        status: 'upcoming',
        is_athletics: false,
        notes: item.notes || null
      };
    });

    // 5. Conflict detection
    const warnings = [];
    const venueTimeMap = {};
    allFixtures.forEach(fix => {
      const vKey = fix.venue;
      const startMs = new Date(fix.scheduled_at).getTime();
      const endMs = new Date(fix.end_time).getTime();
      if (!venueTimeMap[vKey]) venueTimeMap[vKey] = [];
      for (const existing of venueTimeMap[vKey]) {
        if (startMs < existing.endMs && endMs > existing.startMs) {
          warnings.push(`Venue overlap at ${vKey}: "${fix.sport} (${fix.team_a_name} vs ${fix.team_b_name})" overlaps with "${existing.fix.sport} (${existing.fix.team_a_name} vs ${existing.fix.team_b_name})"`);
        }
      }
      venueTimeMap[vKey].push({ startMs, endMs, fix });
    });

    // 6. Save to DB if requested
    if (saveToDb) {
      for (const item of allFixtures) {
        if (item.is_athletics) {
          const isRelay = item.is_relay !== undefined ? Boolean(item.is_relay) : Boolean(/relay|4x[0-9]+/i.test(item.name));
          await query(`
            INSERT INTO athletics_events (organization_id, sport_id, venue_id, name, category, scheduled_at, duration_minutes, status, is_relay)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          `, [req.orgId, item.sport_id, item.venue_id, item.name, item.category, item.scheduled_at, item.duration, item.status, isRelay]);
        } else {
          await query(`
            INSERT INTO fixtures (organization_id, sport_id, venue_id, round, team_a_id, team_b_id, scheduled_at, duration_minutes, status, notes)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
          `, [req.orgId, item.sport_id, item.venue_id, item.round, item.team_a_id, item.team_b_id, item.scheduled_at, item.duration, item.status, item.notes]);
        }
      }
    }

    res.json({
      success: true,
      count: allFixtures.length,
      fixtures: allFixtures,
      warnings,
      summary: {
        totalSports: preparedSports.length,
        sports: preparedSports.map(s => s.name),
        totalVenues: venueObjects.length,
        totalMatches: allFixtures.length,
        estimatedEnd: allFixtures[allFixtures.length - 1]?.end_time,
        savedToDb: saveToDb
      }
    });
  } catch (err) {
    console.error('Multi-sport generation error:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
