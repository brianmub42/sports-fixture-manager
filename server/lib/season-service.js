import { query } from '../db.js';

/**
 * Format milliseconds as readable sprint/track time (e.g., 11.42s or 1:58.30)
 */
export function formatTimeMs(ms) {
  if (ms === null || ms === undefined || isNaN(ms)) return '';
  const totalSeconds = Number(ms) / 1000;
  if (totalSeconds >= 60) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = (totalSeconds % 60).toFixed(2).padStart(5, '0');
    return `${mins}:${secs}`;
  }
  return `${totalSeconds.toFixed(2)}s`;
}

/**
 * Ensure the organization has an active current season; returns the current season row.
 */
export async function ensureCurrentSeason(organizationId) {
  const existing = await query(
    `SELECT * FROM seasons WHERE organization_id = $1 AND is_current = TRUE ORDER BY id DESC LIMIT 1`,
    [organizationId]
  );
  if (existing.rows.length > 0) return existing.rows[0];

  const orgRes = await query('SELECT event_title, created_at FROM organizations WHERE id = $1', [organizationId]);
  const org = orgRes.rows[0] || {};
  const year = new Date().getFullYear();
  const name = org.event_title ? `${org.event_title} (${year})` : `${year} Season`;

  const created = await query(
    `INSERT INTO seasons (organization_id, name, year, term, status, is_current, start_date)
     VALUES ($1, $2, $3, 'Term 1', 'active', TRUE, CURRENT_DATE)
     RETURNING *`,
    [organizationId, name.slice(0, 120), year]
  );
  return created.rows[0];
}

/**
 * Build an immutable end-of-season summary snapshot for an organization/season.
 */
export async function buildSeasonSnapshot(organizationId, seasonId = null) {
  const orgRes = await query('SELECT name, slug, event_title FROM organizations WHERE id = $1', [organizationId]);
  const org = orgRes.rows[0] || {};

  const fixtureFilter = seasonId
    ? `AND (f.season_id = $2 OR (f.season_id IS NULL AND COALESCE(f.is_archived, FALSE) = FALSE))`
    : `AND COALESCE(f.is_archived, FALSE) = FALSE`;
  const athleticsFilter = seasonId
    ? `AND (ae.season_id = $2 OR (ae.season_id IS NULL AND COALESCE(ae.is_archived, FALSE) = FALSE))`
    : `AND COALESCE(ae.is_archived, FALSE) = FALSE`;

  const params = seasonId ? [organizationId, seasonId] : [organizationId];

  // Counts
  const countsRes = await query(
    `SELECT
      (SELECT COUNT(*)::int FROM teams WHERE organization_id = $1) AS teams_count,
      (SELECT COUNT(*)::int FROM sports WHERE organization_id = $1) AS sports_count,
      (SELECT COUNT(*)::int FROM venues WHERE organization_id = $1) AS venues_count,
      (SELECT COUNT(*)::int FROM spectator_feed_posts WHERE organization_id = $1) AS feed_posts_count`,
    [organizationId]
  );

  const fixtureStatsRes = await query(
    `SELECT
      COUNT(*)::int AS total_fixtures,
      COUNT(*) FILTER (WHERE f.status IN ('completed', 'finished'))::int AS completed_fixtures
     FROM fixtures f
     WHERE f.organization_id = $1 ${fixtureFilter}`,
    params
  );

  const athleticsStatsRes = await query(
    `SELECT
      COUNT(*)::int AS total_events,
      COUNT(*) FILTER (WHERE ae.status IN ('completed', 'finished'))::int AS completed_events
     FROM athletics_events ae
     WHERE ae.organization_id = $1 ${athleticsFilter}`,
    params
  );

  // Team map
  const teamsRes = await query(
    'SELECT id, code, name, color FROM teams WHERE organization_id = $1 ORDER BY name ASC',
    [organizationId]
  );
  const teamMap = new Map();
  for (const t of teamsRes.rows) {
    teamMap.set(t.id, {
      team_id: t.id,
      code: t.code,
      name: t.name,
      color: t.color,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      fixture_points: 0,
      athletics_points: 0,
      gold: 0,
      silver: 0,
      bronze: 0,
      total_points: 0
    });
  }

  // Per-sport fixture standings
  const completedFixturesRes = await query(
    `SELECT f.sport_id, s.name AS sport_name, s.win_points, s.draw_points,
            f.team_a_id, f.team_b_id, f.score_a, f.score_b, f.winner_id
     FROM fixtures f
     JOIN sports s ON f.sport_id = s.id
     WHERE f.organization_id = $1
       AND f.status IN ('completed', 'finished')
       AND f.score_a IS NOT NULL AND f.score_b IS NOT NULL
       ${fixtureFilter}`,
    params
  );

  const sportTables = new Map();
  for (const row of completedFixturesRes.rows) {
    const winPts = row.win_points ?? 3;
    const drawPts = row.draw_points ?? 1;

    if (!sportTables.has(row.sport_name)) {
      sportTables.set(row.sport_name, new Map());
    }
    const sMap = sportTables.get(row.sport_name);

    const ensureSportTeam = (tid) => {
      if (!sMap.has(tid)) {
        const base = teamMap.get(tid);
        sMap.set(tid, {
          team_id: tid,
          code: base?.code || '',
          name: base?.name || `Team ${tid}`,
          played: 0,
          wins: 0,
          draws: 0,
          losses: 0,
          points: 0,
          goals_for: 0,
          goals_against: 0
        });
      }
      return sMap.get(tid);
    };

    const aOverall = teamMap.get(row.team_a_id);
    const bOverall = teamMap.get(row.team_b_id);
    const aSport = ensureSportTeam(row.team_a_id);
    const bSport = ensureSportTeam(row.team_b_id);

    aSport.played++;
    bSport.played++;
    aSport.goals_for += Number(row.score_a || 0);
    aSport.goals_against += Number(row.score_b || 0);
    bSport.goals_for += Number(row.score_b || 0);
    bSport.goals_against += Number(row.score_a || 0);

    if (aOverall) aOverall.played++;
    if (bOverall) bOverall.played++;

    if (row.score_a > row.score_b) {
      aSport.wins++;
      aSport.points += winPts;
      bSport.losses++;
      if (aOverall) { aOverall.wins++; aOverall.fixture_points += winPts; }
      if (bOverall) { bOverall.losses++; }
    } else if (row.score_b > row.score_a) {
      bSport.wins++;
      bSport.points += winPts;
      aSport.losses++;
      if (bOverall) { bOverall.wins++; bOverall.fixture_points += winPts; }
      if (aOverall) { aOverall.losses++; }
    } else {
      aSport.draws++;
      bSport.draws++;
      aSport.points += drawPts;
      bSport.points += drawPts;
      if (aOverall) { aOverall.draws++; aOverall.fixture_points += drawPts; }
      if (bOverall) { bOverall.draws++; bOverall.fixture_points += drawPts; }
    }
  }

  // Athletics & Aquatics points and medals
  const athleticsRes = await query(
    `SELECT ar.team_id, ar.placement, ar.points, ar.status, ae.name AS event_name, s.name AS sport_name
     FROM athletics_results ar
     JOIN athletics_events ae ON ar.event_id = ae.id
     LEFT JOIN sports s ON ae.sport_id = s.id
     WHERE ae.organization_id = $1
       AND COALESCE(ar.status, 'OK') = 'OK'
       ${athleticsFilter}`,
    params
  );

  for (const r of athleticsRes.rows) {
    const t = teamMap.get(r.team_id);
    if (!t) continue;
    t.athletics_points += Number(r.points || 0);
    if (r.placement === 1) t.gold++;
    else if (r.placement === 2) t.silver++;
    else if (r.placement === 3) t.bronze++;
  }

  const overallStandings = Array.from(teamMap.values())
    .map((t) => ({
      ...t,
      total_points: t.fixture_points + t.athletics_points
    }))
    .sort((a, b) => b.total_points - a.total_points || b.gold - a.gold || b.wins - a.wins);

  const sportWinners = [];
  for (const [sportName, sMap] of sportTables.entries()) {
    const sorted = Array.from(sMap.values()).sort(
      (a, b) => b.points - a.points || (b.goals_for - b.goals_against) - (a.goals_for - a.goals_against)
    );
    sportWinners.push({
      sport_name: sportName,
      winner: sorted[0] || null,
      runner_up: sorted[1] || null,
      standings: sorted.slice(0, 8)
    });
  }

  return {
    captured_at: new Date().toISOString(),
    event_title: org.event_title || 'Championship',
    counts: {
      ...countsRes.rows[0],
      total_fixtures: fixtureStatsRes.rows[0]?.total_fixtures || 0,
      completed_fixtures: fixtureStatsRes.rows[0]?.completed_fixtures || 0,
      total_athletics_events: athleticsStatsRes.rows[0]?.total_events || 0,
      completed_athletics_events: athleticsStatsRes.rows[0]?.completed_events || 0
    },
    champion: overallStandings[0] && overallStandings[0].total_points > 0 ? overallStandings[0] : null,
    runner_up: overallStandings[1] && overallStandings[1].total_points > 0 ? overallStandings[1] : null,
    overall_standings: overallStandings,
    sport_winners: sportWinners
  };
}

/**
 * Scan athletics/aquatics results for an organization (optionally scoped to a season)
 * and insert/update broken school_records automatically.
 */
export async function syncSchoolRecordsFromAthletics(organizationId, seasonId = null, seasonName = null) {
  const seasonFilter = seasonId
    ? `AND (ae.season_id = $2 OR (ae.season_id IS NULL AND COALESCE(ae.is_archived, FALSE) = FALSE))`
    : `AND COALESCE(ae.is_archived, FALSE) = FALSE`;
  const params = seasonId ? [organizationId, seasonId] : [organizationId];

  const resultsRes = await query(
    `SELECT ar.id, ar.time_ms, ar.distance_m, ar.athlete_name, ar.placement, ar.created_at,
            ae.name AS event_name, COALESCE(ae.category, 'Open') AS category,
            COALESCE(s.name, 'Athletics') AS sport_name,
            t.name AS team_name, t.code AS team_code
     FROM athletics_results ar
     JOIN athletics_events ae ON ar.event_id = ae.id
     LEFT JOIN sports s ON ae.sport_id = s.id
     LEFT JOIN teams t ON ar.team_id = t.id
     WHERE ae.organization_id = $1
       AND COALESCE(ar.status, 'OK') = 'OK'
       AND (ar.time_ms IS NOT NULL AND ar.time_ms > 0 OR ar.distance_m IS NOT NULL AND ar.distance_m > 0)
       ${seasonFilter}`,
    params
  );

  // Group best performance per (sport_name, event_name, category, record_type)
  const bestByKey = new Map();
  for (const row of resultsRes.rows) {
    const isTime = row.time_ms !== null && Number(row.time_ms) > 0;
    const isDistance = !isTime && row.distance_m !== null && Number(row.distance_m) > 0;
    if (!isTime && !isDistance) continue;

    const recordType = isTime ? 'time' : 'distance';
    const numericVal = isTime ? Number(row.time_ms) : Number(row.distance_m);
    const displayVal = isTime ? formatTimeMs(row.time_ms) : `${Number(row.distance_m).toFixed(2)}m`;
    const key = `${row.sport_name}||${row.event_name}||${row.category}||${recordType}`.toLowerCase();

    const currentBest = bestByKey.get(key);
    const isBetter = !currentBest || (isTime ? numericVal < currentBest.numericVal : numericVal > currentBest.numericVal);
    if (isBetter) {
      bestByKey.set(key, {
        sport_name: row.sport_name,
        event_name: row.event_name,
        category: row.category,
        record_type: recordType,
        numericVal,
        displayVal,
        holder_name: (row.athlete_name && row.athlete_name.trim()) || row.team_name || 'Unknown Athlete',
        team_name: row.team_name || '',
        team_code: row.team_code || '',
        achieved_at: row.created_at ? new Date(row.created_at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10)
      });
    }
  }

  let newRecordsCount = 0;
  let brokenRecordsCount = 0;
  const createdRecords = [];

  for (const candidate of bestByKey.values()) {
    const existingRes = await query(
      `SELECT * FROM school_records
       WHERE organization_id = $1
         AND LOWER(sport_name) = LOWER($2)
         AND LOWER(event_name) = LOWER($3)
         AND LOWER(COALESCE(category, 'Open')) = LOWER($4)
         AND record_type = $5
         AND is_active = TRUE
       ORDER BY id DESC LIMIT 1`,
      [organizationId, candidate.sport_name, candidate.event_name, candidate.category, candidate.record_type]
    );

    if (existingRes.rows.length > 0) {
      const existing = existingRes.rows[0];
      const existingNum = Number(existing.numeric_value);
      const breaksRecord = candidate.record_type === 'time'
        ? candidate.numericVal < existingNum
        : candidate.numericVal > existingNum;

      if (!breaksRecord) continue;

      // Mark previous record as superseded (preserving full history!)
      await query('UPDATE school_records SET is_active = FALSE WHERE id = $1', [existing.id]);
      brokenRecordsCount++;
    } else {
      newRecordsCount++;
    }

    const inserted = await query(
      `INSERT INTO school_records (
        organization_id, season_id, sport_name, event_name, category,
        record_type, record_value, numeric_value, holder_name,
        team_name, team_code, achieved_at, season_name, is_active
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, TRUE)
      RETURNING *`,
      [
        organizationId,
        seasonId,
        candidate.sport_name,
        candidate.event_name,
        candidate.category,
        candidate.record_type,
        candidate.displayVal,
        candidate.numericVal,
        candidate.holder_name,
        candidate.team_name,
        candidate.team_code,
        candidate.achieved_at,
        seasonName
      ]
    );
    createdRecords.push(inserted.rows[0]);
  }

  return { newRecordsCount, brokenRecordsCount, createdRecords };
}

/**
 * Archive the current active season and roll over the workspace into a fresh season.
 * All teams, venues, sports, scoring rules, players, and users are preserved under the same school slug.
 */
export async function archiveAndRolloverSeason({
  organizationId,
  newSeasonName,
  newYear,
  newTerm = 'Term 1',
  newEventTitle,
  extractRecords = true,
  recordChampion = true,
  notes = '',
  userId = null
}) {
  const currentSeason = await ensureCurrentSeason(organizationId);
  const snapshot = await buildSeasonSnapshot(organizationId, currentSeason.id);

  let recordsSummary = { newRecordsCount: 0, brokenRecordsCount: 0, createdRecords: [] };
  if (extractRecords) {
    recordsSummary = await syncSchoolRecordsFromAthletics(organizationId, currentSeason.id, currentSeason.name);
  }

  // Optionally record the season overall champion in the Hall of Fame
  if (recordChampion && snapshot.champion) {
    await query(
      `INSERT INTO school_records (
        organization_id, season_id, sport_name, event_name, category,
        record_type, record_value, numeric_value, holder_name,
        team_name, team_code, achieved_at, season_name, is_active, notes
      ) VALUES ($1, $2, 'Overall Championship', 'Season Champion', 'Overall', 'championship', $3, $4, $5, $5, $6, CURRENT_DATE, $7, TRUE, $8)`,
      [
        organizationId,
        currentSeason.id,
        `${snapshot.champion.total_points} pts`,
        snapshot.champion.total_points,
        snapshot.champion.name,
        snapshot.champion.code,
        currentSeason.name,
        `Overall champion for ${currentSeason.name}`
      ]
    );
  }

  // 1. Mark current season archived with immutable snapshot
  const archivedRes = await query(
    `UPDATE seasons
     SET status = 'archived',
         is_current = FALSE,
         end_date = COALESCE(end_date, CURRENT_DATE),
         archived_at = NOW(),
         archived_by = $2,
         summary_snapshot = $3,
         notes = COALESCE(NULLIF($4, ''), notes)
     WHERE id = $1
     RETURNING *`,
    [currentSeason.id, userId, JSON.stringify(snapshot), notes]
  );

  // 2. Link any unlinked fixtures/athletics to the archived season & mark them archived
  await query(
    `UPDATE fixtures
     SET season_id = COALESCE(season_id, $1), is_archived = TRUE
     WHERE organization_id = $2 AND COALESCE(is_archived, FALSE) = FALSE`,
    [currentSeason.id, organizationId]
  );

  await query(
    `UPDATE athletics_events
     SET season_id = COALESCE(season_id, $1), is_archived = TRUE
     WHERE organization_id = $2 AND COALESCE(is_archived, FALSE) = FALSE`,
    [currentSeason.id, organizationId]
  );

  // 3. Create the new active season
  const targetYear = Number(newYear) || new Date().getFullYear();
  const safeName = (newSeasonName || `${newTerm} ${targetYear}`).trim().slice(0, 120);
  const newSeasonRes = await query(
    `INSERT INTO seasons (organization_id, name, year, term, status, is_current, start_date)
     VALUES ($1, $2, $3, $4, 'active', TRUE, CURRENT_DATE)
     RETURNING *`,
    [organizationId, safeName, targetYear, newTerm]
  );

  // 4. Update organization event_title and ensure off-season archive_mode is turned off for the new season
  const titleToSet = (newEventTitle || safeName).trim().slice(0, 150);
  await query(
    `UPDATE organizations
     SET event_title = $1, archive_mode = FALSE, crm_stage = CASE WHEN crm_stage = 'off_season' THEN 'active_client' ELSE crm_stage END
     WHERE id = $2`,
    [titleToSet, organizationId]
  );

  await query(
    `INSERT INTO settings (organization_id, key, value)
     VALUES ($1, 'event_title', $2)
     ON CONFLICT (organization_id, key) DO UPDATE SET value = EXCLUDED.value`,
    [organizationId, titleToSet]
  );

  return {
    archived_season: archivedRes.rows[0],
    new_season: newSeasonRes.rows[0],
    records_synced: {
      new_records: recordsSummary.newRecordsCount,
      broken_records: recordsSummary.brokenRecordsCount
    }
  };
}
