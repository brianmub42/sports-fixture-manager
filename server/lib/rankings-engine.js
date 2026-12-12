import { query } from '../db.js';
import { formatTimeMs } from './season-service.js';

/**
 * Normalize messy school event/category names into canonical discipline, event, age_group, and gender.
 */
export function normalizeEventAndCategory(sportName = '', eventName = '', category = '') {
  const combined = `${sportName} ${eventName} ${category}`.toLowerCase();
  const rawEvent = String(eventName || '').trim();
  const lowerEvent = rawEvent.toLowerCase();

  // 1. Discipline
  let discipline = (sportName || 'Athletics').trim();
  if (/swim|aquatic|pool|freestyle|backstroke|breaststroke|butterfly|medley/.test(combined)) {
    discipline = 'Swimming';
  } else if (/athletic|track|field|sprint|relay|jump|shot\s*put|discus|javelin|hurdle|100m|200m|400m|800m|1500m/.test(combined)) {
    discipline = 'Athletics';
  }

  // 2. Canonical Event Name
  let canonicalEvent = rawEvent || 'Event';
  const eventPatterns = [
    [/4\s*[x×]\s*100/i, '4x100m Relay'],
    [/4\s*[x×]\s*400/i, '4x400m Relay'],
    [/4\s*[x×]\s*50/i, '4x50m Freestyle Relay'],
    [/50\s*m.*free/i, '50m Freestyle'],
    [/100\s*m.*free/i, '100m Freestyle'],
    [/50\s*m.*back/i, '50m Backstroke'],
    [/50\s*m.*breast/i, '50m Breaststroke'],
    [/50\s*m.*butter|50\s*m.*fly/i, '50m Butterfly'],
    [/\b100\s*m\b|100\s*met/i, '100m'],
    [/\b200\s*m\b|200\s*met/i, '200m'],
    [/\b400\s*m\b|400\s*met/i, '400m'],
    [/\b800\s*m\b|800\s*met/i, '800m'],
    [/\b1500\s*m\b|1500\s*met/i, '1500m'],
    [/\b3000\s*m\b|3000\s*met/i, '3000m'],
    [/long\s*jump|\blj\b/i, 'Long Jump'],
    [/high\s*jump|\bhj\b/i, 'High Jump'],
    [/triple\s*jump|\btj\b/i, 'Triple Jump'],
    [/shot\s*put/i, 'Shot Put'],
    [/discus/i, 'Discus'],
    [/javelin/i, 'Javelin'],
    [/hurdle/i, 'Hurdles']
  ];
  for (const [regex, canonical] of eventPatterns) {
    if (regex.test(lowerEvent)) {
      canonicalEvent = canonical;
      break;
    }
  }

  // 3. Age Group
  let ageGroup = 'Open';
  const ageMatch = combined.match(/\b(?:u|under\s*[-]?\s*)(\d{1,2})\b/i);
  if (ageMatch) {
    ageGroup = `U${ageMatch[1]}`;
  } else if (/\bgrade\s*(\d)\b/i.test(combined)) {
    const g = combined.match(/\bgrade\s*(\d)\b/i);
    ageGroup = `Grade ${g[1]}`;
  } else if (/\bjunior/i.test(combined)) {
    ageGroup = 'Junior';
  } else if (/\bsenior/i.test(combined)) {
    ageGroup = 'Senior';
  }

  // 4. Gender
  let gender = 'Open';
  if (/\bgirls?\b|\bfemale\b|\bwomen\b|\bladies\b|u\d{1,2}g\b/i.test(combined)) {
    gender = 'Girls';
  } else if (/\bboys?\b|\bmale\b|\bmen\b|u\d{1,2}b\b/i.test(combined)) {
    gender = 'Boys';
  } else if (/\bmixed\b/i.test(combined)) {
    gender = 'Mixed';
  }

  return { discipline, canonicalEvent, ageGroup, gender };
}

/**
 * Plausibility / Typo Sanity Guardrail.
 * Flags impossible times or distances so scorekeeper typos never pollute national leaderboards.
 */
export function checkPlausibility(canonicalEvent, recordType, numericValue) {
  const val = Number(numericValue);
  if (isNaN(val) || val <= 0) {
    return { valid: false, reason: 'Invalid non-positive performance value' };
  }

  if (recordType === 'time') {
    // numericValue is in milliseconds
    const minMsByEvent = {
      '100m': 9500,          // 9.50s
      '200m': 19000,         // 19.00s
      '400m': 43000,         // 43.00s
      '800m': 100000,        // 1:40.00
      '1500m': 205000,       // 3:25.00
      '4x100m Relay': 36500, // 36.50s
      '50m Freestyle': 20000,
      '50m Backstroke': 22000,
      '50m Breaststroke': 25000,
      '50m Butterfly': 21000
    };
    const minAllowed = minMsByEvent[canonicalEvent];
    if (minAllowed && val < minAllowed) {
      return {
        valid: false,
        reason: `Plausibility check: ${canonicalEvent} time (${formatTimeMs(val)}) is faster than world-record threshold (${formatTimeMs(minAllowed)}). Possible typo.`
      };
    }
  } else if (recordType === 'distance') {
    // numericValue is in meters
    const maxMetersByEvent = {
      'Long Jump': 9.0,
      'High Jump': 2.5,
      'Triple Jump': 18.5,
      'Shot Put': 24.0,
      'Discus': 75.0,
      'Javelin': 100.0
    };
    const maxAllowed = maxMetersByEvent[canonicalEvent];
    if (maxAllowed && val > maxAllowed) {
      return {
        valid: false,
        reason: `Plausibility check: ${canonicalEvent} mark (${val}m) exceeds world-record threshold (${maxAllowed}m). Possible typo.`
      };
    }
  }

  return { valid: true, reason: null };
}

/**
 * Sync athletics_results and school_records into platform_rankings (excludes demo & private schools).
 */
export async function syncPlatformRankings(organizationId = null) {
  const orgFilter = organizationId ? 'AND o.id = $1' : '';
  const params = organizationId ? [organizationId] : [];

  // 1. Scan athletics_results
  const athRes = await query(
    `SELECT ar.id AS source_id, ae.organization_id, ae.season_id,
            COALESCE(s.name, 'Athletics') AS sport_name,
            ae.name AS event_name, COALESCE(ae.category, 'Open') AS category,
            ar.time_ms, ar.distance_m, ar.athlete_name, ar.created_at
     FROM athletics_results ar
     JOIN athletics_events ae ON ar.event_id = ae.id
     JOIN organizations o ON ae.organization_id = o.id
     LEFT JOIN sports s ON ae.sport_id = s.id
     WHERE COALESCE(o.is_demo, FALSE) = FALSE
       AND COALESCE(o.subscription_status, '') != 'deactivated'
       AND COALESCE(o.rankings_privacy_mode, 'school_only') != 'private'
       AND COALESCE(ar.status, 'OK') = 'OK'
       AND ((ar.time_ms IS NOT NULL AND ar.time_ms > 0) OR (ar.distance_m IS NOT NULL AND ar.distance_m > 0))
       ${orgFilter}`,
    params
  );

  // 2. Scan school_records (time / distance records)
  const recRes = await query(
    `SELECT sr.id AS source_id, sr.organization_id, sr.season_id,
            sr.sport_name, sr.event_name, COALESCE(sr.category, 'Open') AS category,
            sr.record_type, sr.record_value, sr.numeric_value, sr.holder_name AS athlete_name,
            sr.achieved_at
     FROM school_records sr
     JOIN organizations o ON sr.organization_id = o.id
     WHERE COALESCE(o.is_demo, FALSE) = FALSE
       AND COALESCE(o.subscription_status, '') != 'deactivated'
       AND COALESCE(o.rankings_privacy_mode, 'school_only') != 'private'
       AND sr.is_active = TRUE
       AND sr.record_type IN ('time', 'distance')
       AND sr.numeric_value IS NOT NULL AND sr.numeric_value > 0
       ${orgFilter}`,
    params
  );

  let synced = 0;
  let flagged = 0;

  const upsertRow = async ({
    orgId, seasonId, sourceType, sourceId, sportName, eventName, category,
    recordType, displayValue, numericValue, athleteName, achievedAt
  }) => {
    const norm = normalizeEventAndCategory(sportName, eventName, category);
    const plausibility = checkPlausibility(norm.canonicalEvent, recordType, numericValue);
    const modStatus = plausibility.valid ? 'approved' : 'flagged';
    if (!plausibility.valid) flagged++;

    const dateObj = achievedAt ? new Date(achievedAt) : new Date();
    const seasonYear = isNaN(dateObj.getTime()) ? new Date().getFullYear() : dateObj.getFullYear();
    const isoDate = isNaN(dateObj.getTime()) ? new Date().toISOString().slice(0, 10) : dateObj.toISOString().slice(0, 10);

    await query(
      `INSERT INTO platform_rankings (
        organization_id, season_id, source_type, source_id,
        discipline, canonical_event, raw_event_name, age_group, gender,
        record_type, display_value, numeric_value, athlete_name,
        achieved_at, season_year, moderation_status, flag_reason
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
      ON CONFLICT (organization_id, source_type, source_id) DO UPDATE SET
        discipline = EXCLUDED.discipline,
        canonical_event = EXCLUDED.canonical_event,
        age_group = EXCLUDED.age_group,
        gender = EXCLUDED.gender,
        display_value = EXCLUDED.display_value,
        numeric_value = EXCLUDED.numeric_value,
        athlete_name = EXCLUDED.athlete_name,
        moderation_status = CASE
          WHEN platform_rankings.moderation_status = 'rejected' THEN 'rejected'
          WHEN platform_rankings.verified_by IS NOT NULL THEN platform_rankings.moderation_status
          ELSE EXCLUDED.moderation_status
        END,
        flag_reason = CASE
          WHEN platform_rankings.verified_by IS NOT NULL THEN platform_rankings.flag_reason
          ELSE EXCLUDED.flag_reason
        END`,
      [
        orgId, seasonId || null, sourceType, sourceId,
        norm.discipline, norm.canonicalEvent, eventName, norm.ageGroup, norm.gender,
        recordType, displayValue, numericValue, (athleteName || '').trim() || null,
        isoDate, seasonYear, modStatus, plausibility.reason
      ]
    );
    synced++;
  };

  for (const row of athRes.rows) {
    const isTime = row.time_ms !== null && Number(row.time_ms) > 0;
    const recordType = isTime ? 'time' : 'distance';
    const numericValue = isTime ? Number(row.time_ms) : Number(row.distance_m);
    const displayValue = isTime ? formatTimeMs(row.time_ms) : `${Number(row.distance_m).toFixed(2)}m`;

    await upsertRow({
      orgId: row.organization_id,
      seasonId: row.season_id,
      sourceType: 'athletics_result',
      sourceId: row.source_id,
      sportName: row.sport_name,
      eventName: row.event_name,
      category: row.category,
      recordType,
      displayValue,
      numericValue,
      athleteName: row.athlete_name,
      achievedAt: row.created_at
    });
  }

  for (const row of recRes.rows) {
    await upsertRow({
      orgId: row.organization_id,
      seasonId: row.season_id,
      sourceType: 'school_record',
      sourceId: row.source_id,
      sportName: row.sport_name,
      eventName: row.event_name,
      category: row.category,
      recordType: row.record_type,
      displayValue: row.record_value,
      numericValue: Number(row.numeric_value),
      athleteName: row.athlete_name,
      achievedAt: row.achieved_at
    });
  }

  return { synced, flagged };
}
