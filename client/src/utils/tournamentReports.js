import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  hasRecordedMatchScore,
  formatMatchScoreInline
} from './sportScoringUtils.js';

// Safe instantiation of jsPDF
const createPdf = (orientation = 'portrait') => {
  if (typeof jsPDF === 'function') {
    return new jsPDF(orientation, 'mm', 'a4');
  }
  if (jsPDF && typeof jsPDF.default === 'function') {
    return new jsPDF.default(orientation, 'mm', 'a4');
  }
  return new jsPDF(orientation, 'mm', 'a4');
};

// Safe autoTable runner
const runAutoTable = (doc, options) => {
  if (typeof autoTable === 'function') {
    autoTable(doc, options);
  } else if (autoTable && typeof autoTable.default === 'function') {
    autoTable.default(doc, options);
  } else if (typeof doc.autoTable === 'function') {
    doc.autoTable(options);
  } else {
    throw new Error('autoTable plugin unavailable');
  }
};

// CSV Export Utility
export const downloadCSV = (filename, headers, rows) => {
  const escapeCell = (val) => {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  const lines = [];
  if (headers && headers.length > 0) {
    lines.push(headers.map(escapeCell).join(','));
  }
  rows.forEach(row => {
    if (!row || row.length === 0) {
      lines.push('');
    } else {
      lines.push(row.map(escapeCell).join(','));
    }
  });

  const csvContent = lines.join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

// -------------------------------------------------------------
// SPORT-AWARE REPORTING INTELLIGENCE HELPERS
// -------------------------------------------------------------
const PLACEMENT_KEYWORDS = [
  'athletics', 'swimming', 'aquatics', 'track', 'field', 'cross country',
  'gala', 'diving', 'rowing', 'cycling', 'triathlon', 'gymnastics', 'marathon',
  'relay', 'pentathlon', 'biathlon', 'heptathlon', 'decathlon', 'canoeing', 'kayaking', 'archery', 'skating'
];
const SETS_GAMES_KEYWORDS = [
  'tennis', 'table tennis', 'badminton', 'squash', 'padel', 'pickleball', 'volleyball', 'beach volleyball'
];
const BONUS_POINTS_KEYWORDS = ['rugby'];
const CRICKET_KEYWORDS = ['cricket', 't20'];

/**
 * Resolves the canonical reporting/scoring paradigm for a sport so placement sports
 * NEVER render Played / Won / Drawn / Lost / PF / PA / Diff columns.
 * Returns one of: 'placement' | 'sets_games' | 'bonus_points' | 'cricket_runs' | 'standard_points'
 */
export const resolveSportScoringMode = (sportMeta, standingsRows = []) => {
  const metaObj = typeof sportMeta === 'object' && sportMeta !== null ? sportMeta : {};
  const innerSport = metaObj.sport && typeof metaObj.sport === 'object' ? metaObj.sport : {};

  const scoringType = String(
    metaObj.scoring_type || innerSport.scoring_type || ''
  ).toLowerCase().trim();
  const scoringSystem = String(
    metaObj.scoring_system || innerSport.scoring_system || ''
  ).toLowerCase().trim();
  const sportName = String(
    typeof sportMeta === 'string'
      ? sportMeta
      : (metaObj.sportName || metaObj.name || innerSport.name || '')
  ).toLowerCase().trim();

  if (scoringType === 'placement' || scoringSystem === 'placement') return 'placement';
  if (scoringSystem === 'sets_games') return 'sets_games';
  if (scoringSystem === 'bonus_points') return 'bonus_points';
  if (scoringSystem === 'cricket_runs') return 'cricket_runs';

  if (PLACEMENT_KEYWORDS.some(k => sportName.includes(k))) return 'placement';
  if (SETS_GAMES_KEYWORDS.some(k => sportName.includes(k))) return 'sets_games';
  if (BONUS_POINTS_KEYWORDS.some(k => sportName.includes(k))) return 'bonus_points';
  if (CRICKET_KEYWORDS.some(k => sportName.includes(k))) return 'cricket_runs';

  const rows = Array.isArray(standingsRows) && standingsRows.length > 0
    ? standingsRows
    : (Array.isArray(metaObj.standings) ? metaObj.standings : []);

  if (rows.length > 0) {
    const sample = rows[0] || {};
    if (
      String(sample.scoring_type || '').toLowerCase() === 'placement' ||
      ((sample.gold !== undefined || sample.gold_count !== undefined || sample.events_entered !== undefined || sample.medals !== undefined) &&
        sample.sets_won === undefined &&
        sample.runs_for === undefined)
    ) {
      return 'placement';
    }
    if (sample.sets_won !== undefined) return 'sets_games';
    if (sample.bonus_pts !== undefined || sample.bonus_points !== undefined) return 'bonus_points';
    if (sample.net_run_rate !== undefined || sample.nrr !== undefined) return 'cricket_runs';
  }

  return scoringSystem === 'standard_points' ? 'standard_points' : 'standard_points';
};

/**
 * Returns true ONLY for true head-to-head match fixtures (never placement heats/relays
 * unioned into /api/fixtures where team_a_id/team_b_id are null and scoring_type === 'placement').
 */
export const isHeadToHeadMatchFixture = (f) => {
  if (!f) return false;
  if (
    f.event_name ||
    f.event_category ||
    f.is_relay !== undefined ||
    Array.isArray(f.podium_results) ||
    Array.isArray(f.results)
  ) {
    return false;
  }
  const mode = resolveSportScoringMode({
    scoring_type: f.scoring_type,
    scoring_system: f.scoring_system,
    name: f.sport_name || f.sport || ''
  });
  if (mode === 'placement') return false;
  const hasRealTeams =
    (f.team_a_id != null && f.team_b_id != null) ||
    (Boolean(f.team_a_code) && Boolean(f.team_b_code));
  return hasRealTeams;
};

/**
 * Builds sport-appropriate headers, formatted rows, footer totals, and column styles for PDF & CSV exports.
 * Strictly omits Played / Won / Drawn / Lost / PF / PA / Diff for placement sports, and reconciles
 * Gold + Silver + Bronze = Total Medals alongside Gold Pts + Silver Pts + Bronze Pts (+ 4th+ Pts) = Total Pts.
 */
export const buildSportStandingsTable = (sportItem) => {
  const rowsData = sportItem?.standings || [];
  const mode = resolveSportScoringMode(sportItem, rowsData);
  const sportName = sportItem?.sportName || sportItem?.name || 'Sport';

  if (mode === 'placement') {
    const parsed = rowsData.map((row) => {
      const gold = Number(row.gold ?? row.gold_count ?? row.first_places ?? 0) || 0;
      const silver = Number(row.silver ?? row.silver_count ?? row.second_places ?? 0) || 0;
      const bronze = Number(row.bronze ?? row.bronze_count ?? row.third_places ?? 0) || 0;
      const medals = gold + silver + bronze;
      const eventsCount = Number(row.events_entered ?? row.played ?? 0) || 0;
      const pts = Number(row.points ?? row.total_points ?? row.total ?? row.pts ?? 0) || 0;
      const goldPts = Number(row.gold_points ?? 0) || 0;
      const silverPts = Number(row.silver_points ?? 0) || 0;
      const bronzePts = Number(row.bronze_points ?? 0) || 0;
      const otherPts = Number(row.other_points ?? 0) || 0;
      const name = row.name || row.team_name || row.code || '-';
      const code = row.code || '';
      const teamLabel = code && code.toUpperCase() !== name.toUpperCase() ? `${name} (${code})` : name;
      return { name, code: code || '-', teamLabel, eventsCount, gold, silver, bronze, medals, goldPts, silverPts, bronzePts, otherPts, pts };
    });

    const hasPointBreakdown = parsed.some(r => (r.goldPts + r.silverPts + r.bronzePts + r.otherPts) > 0);
    const hasOtherPts = parsed.some(r => r.otherPts > 0);

    const sumEvents = parsed.reduce((s, r) => s + r.eventsCount, 0);
    const sumGold = parsed.reduce((s, r) => s + r.gold, 0);
    const sumSilver = parsed.reduce((s, r) => s + r.silver, 0);
    const sumBronze = parsed.reduce((s, r) => s + r.bronze, 0);
    const sumMedals = sumGold + sumSilver + sumBronze;
    const sumGoldPts = parsed.reduce((s, r) => s + r.goldPts, 0);
    const sumSilverPts = parsed.reduce((s, r) => s + r.silverPts, 0);
    const sumBronzePts = parsed.reduce((s, r) => s + r.bronzePts, 0);
    const sumOtherPts = parsed.reduce((s, r) => s + r.otherPts, 0);
    const sumPts = parsed.reduce((s, r) => s + r.pts, 0);

    if (hasPointBreakdown) {
      const headers = hasOtherPts
        ? ['Rank', 'Team / House', 'Evts', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Gold Pts', 'Silver Pts', 'Bronze Pts', '4th+ Pts', 'Total Pts']
        : ['Rank', 'Team / House', 'Evts', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Gold Pts', 'Silver Pts', 'Bronze Pts', 'Total Pts'];

      const csvHeaders = hasOtherPts
        ? ['Sport', 'Rank', 'Team / House', 'Code', 'Events Contested', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Gold Pts', 'Silver Pts', 'Bronze Pts', '4th+ Place Pts', 'Total Points']
        : ['Sport', 'Rank', 'Team / House', 'Code', 'Events Contested', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Gold Pts', 'Silver Pts', 'Bronze Pts', 'Total Points'];

      const rows = parsed.map((r, idx) => (
        hasOtherPts
          ? [`${idx + 1}`, r.teamLabel, r.eventsCount, r.gold, r.silver, r.bronze, r.medals, r.goldPts, r.silverPts, r.bronzePts, r.otherPts, r.pts]
          : [`${idx + 1}`, r.teamLabel, r.eventsCount, r.gold, r.silver, r.bronze, r.medals, r.goldPts, r.silverPts, r.bronzePts, r.pts]
      ));

      const foot = parsed.length > 0
        ? [hasOtherPts
          ? ['TOTAL', 'All Teams / Houses', '—', sumGold, sumSilver, sumBronze, sumMedals, sumGoldPts, sumSilverPts, sumBronzePts, sumOtherPts, sumPts]
          : ['TOTAL', 'All Teams / Houses', '—', sumGold, sumSilver, sumBronze, sumMedals, sumGoldPts, sumSilverPts, sumBronzePts, sumPts]
        ]
        : undefined;

      const csvRows = parsed.map((r, idx) => (
        hasOtherPts
          ? [sportName, `${idx + 1}`, r.name, r.code, r.eventsCount, r.gold, r.silver, r.bronze, r.medals, r.goldPts, r.silverPts, r.bronzePts, r.otherPts, r.pts]
          : [sportName, `${idx + 1}`, r.name, r.code, r.eventsCount, r.gold, r.silver, r.bronze, r.medals, r.goldPts, r.silverPts, r.bronzePts, r.pts]
      ));
      if (parsed.length > 0) {
        csvRows.push(
          hasOtherPts
            ? [sportName, 'TOTAL', 'All Teams / Houses', '-', sumEvents, sumGold, sumSilver, sumBronze, sumMedals, sumGoldPts, sumSilverPts, sumBronzePts, sumOtherPts, sumPts]
            : [sportName, 'TOTAL', 'All Teams / Houses', '-', sumEvents, sumGold, sumSilver, sumBronze, sumMedals, sumGoldPts, sumSilverPts, sumBronzePts, sumPts]
        );
      }

      const columnStyles = hasOtherPts
        ? {
          0: { halign: 'center', width: 11 },
          1: { fontStyle: 'bold', width: 28 },
          2: { halign: 'center', width: 11 },
          3: { halign: 'center', width: 14 },
          4: { halign: 'center', width: 15 },
          5: { halign: 'center', width: 16 },
          6: { halign: 'center', fontStyle: 'bold', width: 16 },
          7: { halign: 'center', width: 14 },
          8: { halign: 'center', width: 14 },
          9: { halign: 'center', width: 15 },
          10: { halign: 'center', width: 13 },
          11: { halign: 'center', fontStyle: 'bold', width: 15 }
        }
        : {
          0: { halign: 'center', width: 12 },
          1: { fontStyle: 'bold', width: 32 },
          2: { halign: 'center', width: 12 },
          3: { halign: 'center', width: 15 },
          4: { halign: 'center', width: 16 },
          5: { halign: 'center', width: 17 },
          6: { halign: 'center', fontStyle: 'bold', width: 18 },
          7: { halign: 'center', width: 15 },
          8: { halign: 'center', width: 15 },
          9: { halign: 'center', width: 15 },
          10: { halign: 'center', fontStyle: 'bold', width: 15 }
        };

      return {
        mode,
        modeLabel: 'Placement & Medal Table',
        headers,
        rows,
        foot,
        csvHeaders,
        csvRows,
        columnStyles
      };
    }

    const headers = ['Rank', 'Team / House', 'Code', 'Events', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Total Pts'];
    const csvHeaders = ['Sport', 'Rank', 'Team / House', 'Code', 'Events Contested', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Total Points'];
    const rows = parsed.map((r, idx) => [
      `${idx + 1}`,
      r.name,
      r.code,
      r.eventsCount,
      r.gold,
      r.silver,
      r.bronze,
      r.medals,
      r.pts
    ]);
    const foot = parsed.length > 0
      ? [['TOTAL', 'All Teams / Houses', '-', sumEvents, sumGold, sumSilver, sumBronze, sumMedals, sumPts]]
      : undefined;
    const csvRows = rows.map(r => [sportName, ...r]);
    if (parsed.length > 0) {
      csvRows.push([sportName, 'TOTAL', 'All Teams / Houses', '-', sumEvents, sumGold, sumSilver, sumBronze, sumMedals, sumPts]);
    }
    return {
      mode,
      modeLabel: 'Placement & Medal Table',
      headers,
      rows,
      foot,
      csvHeaders,
      csvRows,
      columnStyles: {
        0: { halign: 'center', width: 13 },
        1: { fontStyle: 'bold' },
        2: { halign: 'center', width: 16 },
        3: { halign: 'center', width: 16 },
        4: { halign: 'center', width: 20 },
        5: { halign: 'center', width: 20 },
        6: { halign: 'center', width: 22 },
        7: { halign: 'center', fontStyle: 'bold', width: 18 },
        8: { halign: 'center', fontStyle: 'bold', width: 18 }
      }
    };
  }

  if (mode === 'sets_games') {
    const headers = ['Rank', 'Team', 'P', 'W', 'L', 'Sets W', 'Sets L', 'Set +/-', 'Game +/-', 'Pts'];
    const csvHeaders = ['Sport', 'Rank', 'Team', 'Played', 'Won', 'Lost', 'Sets Won', 'Sets Lost', 'Set Diff', 'Game Diff', 'Total Points'];
    const rows = rowsData.map((row, idx) => {
      const sw = row.sets_won ?? row.pf ?? 0;
      const sl = row.sets_lost ?? row.pa ?? 0;
      const sDiff = row.sets_diff ?? (sw - sl);
      const gDiff = row.games_diff ?? 0;
      const pts = row.points ?? row.pts ?? 0;
      return [
        `${idx + 1}`,
        row.name || row.team_name || row.code || '-',
        row.played ?? 0,
        row.won ?? 0,
        row.lost ?? 0,
        sw,
        sl,
        sDiff > 0 ? `+${sDiff}` : sDiff,
        gDiff > 0 ? `+${gDiff}` : gDiff,
        pts
      ];
    });
    const csvRows = rows.map(r => [sportName, ...r]);
    return {
      mode,
      modeLabel: 'Sets & Games Standings',
      headers,
      rows,
      csvHeaders,
      csvRows,
      columnStyles: {
        0: { halign: 'center', width: 12 },
        1: { fontStyle: 'bold' },
        2: { halign: 'center', width: 10 },
        3: { halign: 'center', width: 10 },
        4: { halign: 'center', width: 10 },
        5: { halign: 'center', width: 15 },
        6: { halign: 'center', width: 15 },
        7: { halign: 'center', width: 16 },
        8: { halign: 'center', width: 18 },
        9: { halign: 'center', fontStyle: 'bold', width: 14 }
      }
    };
  }

  if (mode === 'bonus_points') {
    const headers = ['Rank', 'Team', 'P', 'W', 'D', 'L', 'PF', 'PA', 'Diff', 'Tries', 'BP', 'Pts'];
    const csvHeaders = ['Sport', 'Rank', 'Team', 'Played', 'Won', 'Drawn', 'Lost', 'Points For', 'Points Against', 'Diff', 'Tries', 'Bonus Pts', 'Total Points'];
    const rows = rowsData.map((row, idx) => {
      const pf = row.pf ?? row.goals_for ?? 0;
      const pa = row.pa ?? row.goals_against ?? 0;
      const diff = pf - pa;
      return [
        `${idx + 1}`,
        row.name || row.team_name || row.code || '-',
        row.played ?? 0,
        row.won ?? 0,
        row.drawn ?? 0,
        row.lost ?? 0,
        pf,
        pa,
        diff > 0 ? `+${diff}` : diff,
        row.tries_for ?? 0,
        row.bonus_pts ?? 0,
        row.points ?? row.pts ?? 0
      ];
    });
    const csvRows = rows.map(r => [sportName, ...r]);
    return {
      mode,
      modeLabel: 'Bonus Point League Standings',
      headers,
      rows,
      csvHeaders,
      csvRows,
      columnStyles: {
        0: { halign: 'center', width: 11 },
        1: { fontStyle: 'bold' },
        2: { halign: 'center', width: 9 },
        3: { halign: 'center', width: 9 },
        4: { halign: 'center', width: 9 },
        5: { halign: 'center', width: 9 },
        6: { halign: 'center', width: 12 },
        7: { halign: 'center', width: 12 },
        8: { halign: 'center', width: 12 },
        9: { halign: 'center', width: 12 },
        10: { halign: 'center', width: 11 },
        11: { halign: 'center', fontStyle: 'bold', width: 13 }
      }
    };
  }

  if (mode === 'cricket_runs') {
    const headers = ['Rank', 'Team', 'P', 'W', 'Tied', 'L', 'Runs For', 'Runs Agst', 'NRR', 'Pts'];
    const csvHeaders = ['Sport', 'Rank', 'Team', 'Played', 'Won', 'Tied', 'Lost', 'Runs For', 'Runs Against', 'Net Run Rate', 'Total Points'];
    const rows = rowsData.map((row, idx) => {
      const nrr = Number(row.net_run_rate ?? row.nrr ?? 0);
      const nrrStr = row.nrr_formatted || `${nrr >= 0 ? '+' : ''}${nrr.toFixed(3)}`;
      return [
        `${idx + 1}`,
        row.name || row.team_name || row.code || '-',
        row.played ?? 0,
        row.won ?? 0,
        row.tied ?? row.drawn ?? 0,
        row.lost ?? 0,
        row.runs_for ?? row.pf ?? 0,
        row.runs_against ?? row.pa ?? 0,
        nrrStr,
        row.points ?? row.pts ?? 0
      ];
    });
    const csvRows = rows.map(r => [sportName, ...r]);
    return {
      mode,
      modeLabel: 'Cricket & Net Run Rate Standings',
      headers,
      rows,
      csvHeaders,
      csvRows,
      columnStyles: {
        0: { halign: 'center', width: 12 },
        1: { fontStyle: 'bold' },
        2: { halign: 'center', width: 10 },
        3: { halign: 'center', width: 10 },
        4: { halign: 'center', width: 12 },
        5: { halign: 'center', width: 10 },
        6: { halign: 'center', width: 16 },
        7: { halign: 'center', width: 17 },
        8: { halign: 'center', width: 18 },
        9: { halign: 'center', fontStyle: 'bold', width: 14 }
      }
    };
  }

  // Default: standard_points (head-to-head match sports)
  const headers = ['Rank', 'Team', 'P', 'W', 'D', 'L', 'PF', 'PA', 'Diff', 'Pts'];
  const csvHeaders = ['Sport', 'Rank', 'Team', 'Played', 'Won', 'Drawn', 'Lost', 'Points For', 'Points Against', 'Diff', 'Total Points'];
  const rows = rowsData.map((row, idx) => {
    const pf = row.pf ?? row.goals_for ?? 0;
    const pa = row.pa ?? row.goals_against ?? 0;
    const diff = (row.goal_difference !== undefined) ? row.goal_difference : (pf - pa);
    return [
      `${idx + 1}`,
      row.name || row.team_name || row.code || '-',
      row.played ?? 0,
      row.won ?? 0,
      row.drawn ?? 0,
      row.lost ?? 0,
      pf,
      pa,
      diff > 0 ? `+${diff}` : diff,
      row.points ?? row.pts ?? 0
    ];
  });
  const csvRows = rows.map(r => [sportName, ...r]);
  return {
    mode: 'standard_points',
    modeLabel: 'League Standings',
    headers,
    rows,
    csvHeaders,
    csvRows,
    columnStyles: {
      0: { halign: 'center', width: 12 },
      1: { fontStyle: 'bold' },
      2: { halign: 'center', width: 10 },
      3: { halign: 'center', width: 10 },
      4: { halign: 'center', width: 10 },
      5: { halign: 'center', width: 10 },
      6: { halign: 'center', width: 12 },
      7: { halign: 'center', width: 12 },
      8: { halign: 'center', width: 12 },
      9: { halign: 'center', fontStyle: 'bold', width: 14 }
    }
  };
};

// Format time (ms) or distance (m) cleanly for Athletics & Aquatics results
export const formatAthleticMark = (r) => {
  if (!r) return '-';
  const timeMs = r.time_ms ?? r.timeMs;
  const distanceM = r.distance_m ?? r.distanceM;

  if (timeMs !== null && timeMs !== undefined && Number(timeMs) > 0) {
    const ms = Number(timeMs);
    const totalSec = Math.floor(ms / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    const millis = Math.floor((ms % 1000) / 10);
    return mins > 0
      ? `${mins}:${String(secs).padStart(2, '0')}.${String(millis).padStart(2, '0')}`
      : `${secs}.${String(millis).padStart(2, '0')}s`;
  }
  if (distanceM !== null && distanceM !== undefined && Number(distanceM) > 0) {
    return `${Number(distanceM).toFixed(2)}m`;
  }
  return '-';
};

/**
 * Strips redundant trailing "(Category)" from placement event names when Category
 * already has its own dedicated table column.
 */
export const cleanPlacementEventName = (rawName, category = '') => {
  const name = String(rawName || '').trim();
  const cat = String(category || '').trim();
  if (!name) return 'Event';
  if (cat) {
    const suffix = `(${cat})`;
    if (name.toLowerCase().endsWith(suffix.toLowerCase())) {
      return name.slice(0, name.length - suffix.length).trim() || name;
    }
  }
  return name;
};

/**
 * Formats a specific placement slot (e.g. 1st Gold, 2nd Silver, 3rd Bronze, 4th Place)
 * meaningfully for human readers, adapting automatically whether individual athlete names,
 * stopwatch/distance marks, or house/team placements were recorded.
 */
export const formatPlacementCell = (results = [], targetPlace, { includePoints = true } = {}) => {
  if (!Array.isArray(results) || results.length === 0) return '—';
  const matches = results.filter((r) => {
    if (!r) return false;
    const st = String(r.status || 'OK').toUpperCase();
    if (st !== 'OK') return false;
    return Number(r.placement) === Number(targetPlace);
  });

  if (matches.length === 0) return '—';

  const isMultiTie = matches.length > 1;
  return matches
    .map((r) => {
      const teamName = r.team_name || r.teamName || r.team_code || r.teamCode || 'Team';
      const teamCode = r.team_code || r.teamCode || '';
      const athlete = String(r.athlete_name || r.athleteName || '').trim();
      const mark = formatAthleticMark(r);
      const pts = Number(r.points) || 0;
      const tiePrefix = r.tied || isMultiTie ? 'T: ' : '';
      const ptsTag = includePoints && pts > 0 ? `+${pts}` : '';

      if (athlete && mark !== '-') {
        return `${tiePrefix}${athlete} (${teamCode || teamName} · ${mark})`;
      }
      if (athlete) {
        return `${tiePrefix}${athlete} (${teamCode || teamName}${ptsTag ? ` · ${ptsTag}` : ''})`;
      }
      if (mark !== '-') {
        return `${tiePrefix}${teamName} (${mark}${ptsTag ? ` · ${ptsTag}` : ''})`;
      }
      return `${tiePrefix}${teamName}${ptsTag ? ` (${ptsTag})` : ''}`;
    })
    .join(' / ');
};

/**
 * Parses legacy podium summary strings ("1st: SABLE  |  2nd: IMPALA" or "SAB: 1, IMP: 2")
 * into structured placement entries when full results arrays are not attached.
 */
const parseLegacyPodiumString = (str) => {
  const raw = String(str || '').trim();
  if (!raw || raw.toUpperCase() === 'TBD' || raw.toLowerCase().includes('all teams compete')) {
    return [];
  }
  const parsed = [];
  const pipeParts = raw.includes('|') ? raw.split('|') : raw.split(',');
  pipeParts.forEach((segment) => {
    const part = segment.trim();
    if (!part) return;
    // Pattern A: "1st: SABLE" / "2nd: IMPALA"
    const ordMatch = part.match(/^(\d+)(?:st|nd|rd|th)?\s*:\s*(.+)$/i);
    if (ordMatch) {
      parsed.push({
        placement: Number(ordMatch[1]),
        team_name: ordMatch[2].trim(),
        status: 'OK'
      });
      return;
    }
    // Pattern B: "SAB: 1"
    const codeMatch = part.match(/^(.+?)\s*:\s*(\d+)$/);
    if (codeMatch) {
      parsed.push({
        placement: Number(codeMatch[2]),
        team_code: codeMatch[1].trim(),
        team_name: codeMatch[1].trim(),
        status: 'OK'
      });
    }
  });
  return parsed;
};

/**
 * Normalizes either /api/athletics/events items or placement items from /api/fixtures
 * into a unified chronological placement event structure.
 */
export const normalizePlacementEventsInput = (items = []) => {
  return (items || [])
    .filter(Boolean)
    .map((item) => {
      const category = String(item.category ?? item.event_category ?? item.round ?? '').trim();
      const rawName = item.event_name || item.name || item.team_a_name || 'Event';
      const cleanName = cleanPlacementEventName(rawName, category);
      const sportName = item.sport_name || item.sportName || item.sport || 'Athletics / Aquatics';
      const venueName = item.venue_name || item.venueName || item.venue || '';
      const scheduledAt = item.scheduled_at || item.scheduledAt || null;

      let results = [];
      if (Array.isArray(item.results) && item.results.length > 0) {
        results = item.results;
      } else if (Array.isArray(item.podium_results) && item.podium_results.length > 0) {
        results = item.podium_results;
      } else if (item.team_b_name) {
        results = parseLegacyPodiumString(item.team_b_name);
      }

      const validPlacements = results.filter((r) => {
        const st = String(r?.status || 'OK').toUpperCase();
        return st === 'OK' && r?.placement != null;
      });
      const isCompleted =
        String(item.status || '').toLowerCase() === 'completed' || validPlacements.length > 0;

      return {
        id: item.id,
        name: cleanName,
        category,
        sportName,
        venueName,
        scheduledAt,
        timeLabel: item.time || '',
        status: isCompleted ? 'completed' : String(item.status || 'upcoming').toLowerCase(),
        isCompleted,
        results
      };
    });
};

/**
 * Builds a reader-meaningful Placement Event Results & Podium Summary table
 * (strictly chronological, zero Matchup/Score/vs/TBD columns, and uncontested upcoming
 * events separated cleanly so they never sit at the top of an official results report).
 */
export const buildPlacementEventSummaryTable = (rawItems = [], { filterSport = 'All', includeAll = true } = {}) => {
  const normalized = normalizePlacementEventsInput(rawItems).filter((ev) =>
    filterSport && filterSport !== 'All' ? ev.sportName === filterSport : true
  );

  const sortChronological = (a, b) => {
    const tA = a.scheduledAt ? new Date(a.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
    const tB = b.scheduledAt ? new Date(b.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
    if (tA !== tB) return tA - tB;
    return Number(a.id || 0) - Number(b.id || 0);
  };

  const completedEvents = normalized.filter((e) => e.isCompleted).sort(sortChronological);
  const pendingEvents = normalized.filter((e) => !e.isCompleted).sort(sortChronological);
  const isResultsMode = completedEvents.length > 0;
  const targetEvents = includeAll
    ? normalized.slice().sort(sortChronological)
    : (completedEvents.length > 0 ? completedEvents : pendingEvents);
  const activeEvents = targetEvents;

  const uniqueSports = Array.from(new Set(activeEvents.map((e) => e.sportName).filter(Boolean)));
  const uniqueVenues = Array.from(new Set(activeEvents.map((e) => e.venueName).filter(Boolean)));
  const dateSet = new Set();
  activeEvents.forEach((e) => {
    if (e.scheduledAt) {
      const d = new Date(e.scheduledAt);
      if (!isNaN(d.getTime())) {
        dateSet.add(d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }));
      }
    }
  });
  const uniqueDates = Array.from(dateSet);
  const singleDate = uniqueDates.length === 1 ? uniqueDates[0] : null;
  const multiSport = uniqueSports.length > 1;

  const formatRowTime = (ev, includeDateAlways = false) => {
    if (ev.scheduledAt) {
      const d = new Date(ev.scheduledAt);
      if (!isNaN(d.getTime())) {
        const tPart = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        if (!singleDate || includeDateAlways) {
          const dPart = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
          return `${dPart} ${tPart}`;
        }
        return tPart;
      }
    }
    return ev.timeLabel || '—';
  };

  if (!isResultsMode) {
    // Pre-meet schedule mode (0 completed events so far): clean event program, zero vs/TBD/Score
    const headers = multiSport
      ? ['#', 'Time', 'Sport', 'Event / Discipline', 'Age / Category', 'Venue', 'Status']
      : ['#', 'Time', 'Event / Discipline', 'Age / Category', 'Venue', 'Status'];

    const rows = pendingEvents.map((ev, idx) =>
      multiSport
        ? [idx + 1, formatRowTime(ev), ev.sportName, ev.name, ev.category || 'Open', ev.venueName || '—', 'SCHEDULED']
        : [idx + 1, formatRowTime(ev), ev.name, ev.category || 'Open', ev.venueName || '—', 'SCHEDULED']
    );

    const csvHeaders = ['Event #', 'Date / Time', 'Sport', 'Venue', 'Event / Discipline', 'Category', 'Status'];
    const csvRows = pendingEvents.map((ev, idx) => [
      idx + 1,
      formatRowTime(ev, true),
      ev.sportName,
      ev.venueName || '',
      ev.name,
      ev.category || 'Open',
      'SCHEDULED'
    ]);

    return {
      isResultsMode: false,
      completedCount: 0,
      pendingCount: pendingEvents.length,
      pendingLabels: [],
      singleDate,
      uniqueSports,
      uniqueVenues,
      totalPointsAwarded: 0,
      goldAwarded: 0,
      silverAwarded: 0,
      bronzeAwarded: 0,
      hasFourthPlace: false,
      headers,
      rows,
      csvHeaders,
      csvRows,
      columnStyles: {
        0: { halign: 'center', fontStyle: 'bold', width: 11 },
        1: { width: singleDate ? 22 : 30 },
        ...(multiSport ? { 3: { fontStyle: 'bold' } } : { 2: { fontStyle: 'bold' } })
      }
    };
  }

  // Official Completed Event Results & Podium Mode (or Complete Meet Ledger with both completed & upcoming)
  const hasFourthPlace = targetEvents.some((ev) =>
    ev.results.some((r) => String(r?.status || 'OK').toUpperCase() === 'OK' && Number(r?.placement) === 4)
  );
  const hasMixedStatus = targetEvents.some(e => e.isCompleted) && targetEvents.some(e => !e.isCompleted);

  let totalPointsAwarded = 0;
  let goldAwarded = 0;
  let silverAwarded = 0;
  let bronzeAwarded = 0;

  completedEvents.forEach((ev) => {
    ev.results.forEach((r) => {
      if (String(r?.status || 'OK').toUpperCase() !== 'OK') return;
      totalPointsAwarded += Number(r?.points) || 0;
      const p = Number(r?.placement);
      if (p === 1) goldAwarded += 1;
      else if (p === 2) silverAwarded += 1;
      else if (p === 3) bronzeAwarded += 1;
    });
  });

  const headers = [
    '#',
    'Time',
    ...(multiSport ? ['Sport'] : []),
    'Event / Discipline',
    'Category',
    '1st [Gold]',
    '2nd [Silver]',
    '3rd [Bronze]',
    ...(hasFourthPlace ? ['4th Place'] : []),
    ...(hasMixedStatus ? ['Status'] : [])
  ];

  const rows = targetEvents.map((ev, idx) => {
    if (!ev.isCompleted) {
      return [
        idx + 1,
        formatRowTime(ev),
        ...(multiSport ? [ev.sportName] : []),
        ev.name,
        ev.category || 'Open',
        'Scheduled',
        '—',
        '—',
        ...(hasFourthPlace ? ['—'] : []),
        ...(hasMixedStatus ? ['UPCOMING'] : [])
      ];
    }
    return [
      idx + 1,
      formatRowTime(ev),
      ...(multiSport ? [ev.sportName] : []),
      ev.name,
      ev.category || 'Open',
      formatPlacementCell(ev.results, 1),
      formatPlacementCell(ev.results, 2),
      formatPlacementCell(ev.results, 3),
      ...(hasFourthPlace ? [formatPlacementCell(ev.results, 4)] : []),
      ...(hasMixedStatus ? ['COMPLETED'] : [])
    ];
  });

  const csvHeaders = [
    'Event #',
    'Date / Time',
    'Sport',
    'Venue',
    'Event / Discipline',
    'Category',
    '1st (Gold)',
    '2nd (Silver)',
    '3rd (Bronze)',
    ...(hasFourthPlace ? ['4th Place'] : []),
    'Event Points Awarded'
  ];

  const csvRows = completedEvents.map((ev, idx) => {
    const evPts = ev.results.reduce(
      (sum, r) => (String(r?.status || 'OK').toUpperCase() === 'OK' ? sum + (Number(r?.points) || 0) : sum),
      0
    );
    return [
      idx + 1,
      formatRowTime(ev, true),
      ev.sportName,
      ev.venueName || '',
      ev.name,
      ev.category || 'Open',
      formatPlacementCell(ev.results, 1),
      formatPlacementCell(ev.results, 2),
      formatPlacementCell(ev.results, 3),
      ...(hasFourthPlace ? [formatPlacementCell(ev.results, 4)] : []),
      evPts
    ];
  });

  const goldColIdx = multiSport ? 5 : 4;
  const silverColIdx = goldColIdx + 1;
  const bronzeColIdx = goldColIdx + 2;
  const fourthColIdx = goldColIdx + 3;
  const eventColIdx = multiSport ? 3 : 2;
  const catColIdx = multiSport ? 4 : 3;

  const columnStyles = {
    0: { halign: 'center', fontStyle: 'bold', width: 9 },
    1: { width: singleDate ? 18 : 25 },
    ...(multiSport ? { 2: { width: 18 } } : {}),
    [eventColIdx]: { fontStyle: 'bold', width: hasFourthPlace ? (multiSport ? 30 : 38) : (multiSport ? 38 : 48) },
    [catColIdx]: { width: hasFourthPlace ? 24 : 28 },
    [goldColIdx]: { fontStyle: 'bold', width: hasFourthPlace ? 24 : 30 },
    [silverColIdx]: { width: hasFourthPlace ? 23 : 29 },
    [bronzeColIdx]: { width: hasFourthPlace ? 23 : 28 },
    ...(hasFourthPlace ? { [fourthColIdx]: { width: 21 } } : {})
  };

  return {
    isResultsMode: true,
    completedCount: completedEvents.length,
    pendingCount: pendingEvents.length,
    pendingLabels: pendingEvents.map((ev) => `${ev.name}${ev.category ? ` (${ev.category})` : ''}`),
    singleDate,
    uniqueSports,
    uniqueVenues,
    totalPointsAwarded,
    goldAwarded,
    silverAwarded,
    bronzeAwarded,
    hasFourthPlace,
    goldColIdx,
    silverColIdx,
    bronzeColIdx,
    headers,
    rows,
    csvHeaders,
    csvRows,
    columnStyles
  };
};

/**
 * Pure aggregator for Individual Medals & Immediate Post-Event Awards.
 * Aggregates podium placements (1st Gold, 2nd Silver, 3rd Bronze) per individual,
 * per team/house (for distributing medals to teams), and per completed event.
 */
export const aggregateIndividualMedals = (events = [], filters = {}) => {
  const {
    eventId = 'All',
    sportName = 'All',
    category = 'All',
    teamCode = 'All'
  } = filters || {};

  const individualMap = new Map();
  const teamMap = new Map();
  const eventList = [];

  (events || []).forEach((ev) => {
    if (!ev) return;
    // Only include completed events (or explicitly targeted event with logged results)
    const isCompleted = ev.status === 'completed' || (!ev.status && Array.isArray(ev.results) && ev.results.length > 0);
    if (!isCompleted) return;

    if (eventId && eventId !== 'All' && eventId !== 'all' && String(ev.id) !== String(eventId)) return;
    const evSport = ev.sport_name || ev.sportName || 'Athletics';
    if (sportName && sportName !== 'All' && evSport !== sportName) return;
    const evCat = ev.category || '';
    if (category && category !== 'All' && evCat !== category) return;

    const podiumRows = [];

    (ev.results || []).forEach((r, rIdx) => {
      if (!r) return;
      const status = String(r.status || 'OK').toUpperCase();
      if (status !== 'OK') return;

      const place = Number(r.placement);
      if (![1, 2, 3].includes(place)) return;

      const rTeamId = r.team_id ?? r.teamId ?? null;
      const rTeamCode = r.team_code ?? r.teamCode ?? '';
      const rTeamName = r.team_name ?? r.teamName ?? rTeamCode ?? 'Team';
      const rTeamColor = r.team_color ?? r.teamColor ?? '#2563eb';
      const rTeamLogo = r.team_logo ?? r.teamLogo ?? null;

      if (teamCode && teamCode !== 'All' && teamCode !== '') {
        const matchCode = rTeamCode && String(rTeamCode).toUpperCase() === String(teamCode).toUpperCase();
        const matchId = rTeamId !== null && String(rTeamId) === String(teamCode);
        if (!matchCode && !matchId) return;
      }

      const rawName = String(r.athlete_name ?? r.athleteName ?? '').trim();
      const isUnnamed = rawName.length === 0;
      const displayName = isUnnamed
        ? `${rTeamName} Competitor`
        : rawName;

      const teamIdentity = String(rTeamCode || rTeamId || rTeamName).toLowerCase();
      const indKey = isUnnamed
        ? `unnamed:${ev.id || ev.name}:${r.id || `${teamIdentity}-${place}-${rIdx}`}`
        : `named:${teamIdentity}:${rawName.toLowerCase()}`;

      const medal = place === 1 ? 'Gold' : place === 2 ? 'Silver' : 'Bronze';
      const pts = Number(r.points) || 0;
      const mark = formatAthleticMark(r);

      const eventEntry = {
        eventId: ev.id,
        eventName: ev.name || 'Event',
        category: evCat,
        sportName: evSport,
        venueName: ev.venue_name || ev.venueName || '',
        scheduledAt: ev.scheduled_at || ev.scheduledAt || null,
        placement: place,
        medal,
        tied: !!r.tied,
        mark,
        timeMs: r.time_ms ?? r.timeMs ?? null,
        distanceM: r.distance_m ?? r.distanceM ?? null,
        points: pts
      };

      // 1. Individual tally
      if (!individualMap.has(indKey)) {
        individualMap.set(indKey, {
          key: indKey,
          athleteName: displayName,
          isUnnamed,
          teamId: rTeamId,
          teamCode: rTeamCode,
          teamName: rTeamName,
          teamColor: rTeamColor,
          teamLogo: rTeamLogo,
          categories: [],
          sports: [],
          gold: 0,
          silver: 0,
          bronze: 0,
          totalMedals: 0,
          totalPoints: 0,
          events: []
        });
      }
      const ind = individualMap.get(indKey);
      if (place === 1) ind.gold += 1;
      else if (place === 2) ind.silver += 1;
      else if (place === 3) ind.bronze += 1;
      ind.totalMedals += 1;
      ind.totalPoints += pts;
      if (evCat && !ind.categories.includes(evCat)) ind.categories.push(evCat);
      if (evSport && !ind.sports.includes(evSport)) ind.sports.push(evSport);
      ind.events.push(eventEntry);

      // 2. Team awards grouping
      if (!teamMap.has(teamIdentity)) {
        teamMap.set(teamIdentity, {
          teamId: rTeamId,
          teamCode: rTeamCode,
          teamName: rTeamName,
          teamColor: rTeamColor,
          teamLogo: rTeamLogo,
          gold: 0,
          silver: 0,
          bronze: 0,
          totalMedals: 0,
          totalPoints: 0,
          medalistKeys: new Set(),
          awardItems: []
        });
      }
      const tm = teamMap.get(teamIdentity);
      if (place === 1) tm.gold += 1;
      else if (place === 2) tm.silver += 1;
      else if (place === 3) tm.bronze += 1;
      tm.totalMedals += 1;
      tm.totalPoints += pts;
      tm.medalistKeys.add(indKey);
      tm.awardItems.push({
        athleteName: displayName,
        isUnnamed,
        eventName: ev.name || 'Event',
        category: evCat,
        sportName: evSport,
        placement: place,
        medal,
        tied: !!r.tied,
        mark,
        points: pts
      });

      podiumRows.push({
        placement: place,
        medal,
        tied: !!r.tied,
        athleteName: displayName,
        isUnnamed,
        teamId: rTeamId,
        teamCode: rTeamCode,
        teamName: rTeamName,
        teamColor: rTeamColor,
        mark,
        points: pts
      });
    });

    if (podiumRows.length > 0) {
      podiumRows.sort((a, b) => a.placement - b.placement);
      eventList.push({
        eventId: ev.id,
        eventName: ev.name || 'Event',
        category: evCat,
        sportName: evSport,
        venueName: ev.venue_name || ev.venueName || '',
        scheduledAt: ev.scheduled_at || ev.scheduledAt || null,
        podium: podiumRows
      });
    }
  });

  const sortIndividuals = (a, b) => {
    if (b.gold !== a.gold) return b.gold - a.gold;
    if (b.silver !== a.silver) return b.silver - a.silver;
    if (b.bronze !== a.bronze) return b.bronze - a.bronze;
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (a.isUnnamed !== b.isUnnamed) return a.isUnnamed ? 1 : -1;
    return a.athleteName.localeCompare(b.athleteName);
  };

  const individuals = Array.from(individualMap.values()).sort(sortIndividuals);

  const byTeam = Array.from(teamMap.values())
    .map(tm => ({
      teamId: tm.teamId,
      teamCode: tm.teamCode,
      teamName: tm.teamName,
      teamColor: tm.teamColor,
      teamLogo: tm.teamLogo,
      gold: tm.gold,
      silver: tm.silver,
      bronze: tm.bronze,
      totalMedals: tm.totalMedals,
      totalPoints: tm.totalPoints,
      medalists: Array.from(tm.medalistKeys)
        .map(k => individualMap.get(k))
        .filter(Boolean)
        .sort(sortIndividuals),
      awardItems: tm.awardItems.sort((a, b) => a.placement - b.placement || a.eventName.localeCompare(b.eventName))
    }))
    .sort((a, b) => {
      if (b.gold !== a.gold) return b.gold - a.gold;
      if (b.silver !== a.silver) return b.silver - a.silver;
      if (b.bronze !== a.bronze) return b.bronze - a.bronze;
      if (b.totalMedals !== a.totalMedals) return b.totalMedals - a.totalMedals;
      return (a.teamName || '').localeCompare(b.teamName || '');
    });

  // Sort events most-recently scheduled/completed first so immediate post-event ceremony is top of list
  const byEvent = eventList.sort((a, b) => {
    const tA = a.scheduledAt ? new Date(a.scheduledAt).getTime() : 0;
    const tB = b.scheduledAt ? new Date(b.scheduledAt).getTime() : 0;
    if (tB !== tA) return tB - tA;
    return Number(b.eventId || 0) - Number(a.eventId || 0);
  });

  const totalGold = individuals.reduce((s, i) => s + i.gold, 0);
  const totalSilver = individuals.reduce((s, i) => s + i.silver, 0);
  const totalBronze = individuals.reduce((s, i) => s + i.bronze, 0);

  return {
    summary: {
      totalIndividuals: individuals.length,
      totalGold,
      totalSilver,
      totalBronze,
      totalMedals: totalGold + totalSilver + totalBronze,
      eventsCount: byEvent.length
    },
    individuals,
    byTeam,
    byEvent
  };
};

// Standard Header & Footer
const drawReportHeader = (doc, orgName, eventTitle, reportTitle, subhead = '') => {
  const dateStr = new Date().toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });

  // Top Accent Bar
  doc.setFillColor(37, 99, 235); // Blue-600
  doc.rect(0, 0, 210, 5, 'F');

  // Org Name
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42); // Slate-900
  doc.text(orgName || 'Sports Fixture Manager', 14, 18);

  // Event Title
  doc.setFontSize(12);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105); // Slate-600
  doc.text(eventTitle || 'Tournament Championship', 14, 25);

  // Report Title Box
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59); // Slate-800
  doc.text(reportTitle.toUpperCase(), 14, 34);

  if (subhead) {
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(subhead, 14, 39);
  }

  // Date Generated
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(148, 163, 184); // Slate-400
  doc.text(`Generated: ${dateStr}`, 196, 34, { align: 'right' });
};

const drawSignOffBlock = (doc, startY, leftTitle = 'TOURNAMENT DIRECTOR SIGNATURE', rightTitle = 'HEAD OF SPORTS / ADJUDICATOR') => {
  const pageHeight = doc.internal.pageSize.height;
  let y = startY + 15;
  if (y > pageHeight - 35) {
    doc.addPage();
    y = 30;
  }

  doc.setDrawColor(203, 213, 225); // Slate-300
  doc.setLineWidth(0.5);

  // Line 1
  doc.line(14, y + 10, 85, y + 10);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(71, 85, 105);
  doc.text(leftTitle, 14, y + 15);
  doc.setFont('helvetica', 'normal');
  doc.text('Date / Time: ___________________', 14, y + 20);

  // Line 2
  doc.line(125, y + 10, 196, y + 10);
  doc.setFont('helvetica', 'bold');
  doc.text(rightTitle, 125, y + 15);
  doc.setFont('helvetica', 'normal');
  doc.text('Date / Time: ___________________', 125, y + 20);
};

// Medal & point extractors supporting both /api/standings/log and legacy shapes
const extractGold = (item) => Number(item?.gold ?? item?.gold_count ?? item?.first_places ?? 0) || 0;
const extractSilver = (item) => Number(item?.silver ?? item?.silver_count ?? item?.second_places ?? 0) || 0;
const extractBronze = (item) => Number(item?.bronze ?? item?.bronze_count ?? item?.third_places ?? 0) || 0;
const extractTotalPoints = (item) => Number(item?.total_points ?? item?.total ?? item?.points ?? item?.pts ?? 0) || 0;

const buildOverallShieldTable = (leaderboard = [], sports = []) => {
  const hasPlacementSport = Array.isArray(sports) && sports.length > 0
    ? sports.some(s => resolveSportScoringMode(s) === 'placement')
    : true;
  const anyMedalsRecorded = leaderboard.some(item => (extractGold(item) + extractSilver(item) + extractBronze(item)) > 0);
  const showMedalColumns = hasPlacementSport || anyMedalsRecorded;

  const parsed = leaderboard.map((item, idx) => {
    const g = extractGold(item);
    const s = extractSilver(item);
    const b = extractBronze(item);
    const medals = g + s + b;
    const totalPts = extractTotalPoints(item);
    const goldPts = Number(item?.gold_points ?? 0) || 0;
    const silverPts = Number(item?.silver_points ?? 0) || 0;
    const bronzePts = Number(item?.bronze_points ?? 0) || 0;
    const otherPts = Number(item?.other_points ?? 0) || 0;
    const name = item?.name || item?.code || '-';
    const code = item?.code || '';
    const teamLabel = code && code.toUpperCase() !== name.toUpperCase() ? `${name} (${code})` : name;
    return {
      rankStr: idx === 0 ? '1st [C]' : `${idx + 1}`,
      rankNum: idx + 1,
      name,
      code: code || '-',
      teamLabel,
      g,
      s,
      b,
      medals,
      goldPts,
      silverPts,
      bronzePts,
      otherPts,
      totalPts
    };
  });

  const hasPointBreakdown = parsed.some(r => (r.goldPts + r.silverPts + r.bronzePts + r.otherPts) > 0);
  const hasOtherPts = parsed.some(r => r.otherPts > 0);

  const sumGold = parsed.reduce((acc, r) => acc + r.g, 0);
  const sumSilver = parsed.reduce((acc, r) => acc + r.s, 0);
  const sumBronze = parsed.reduce((acc, r) => acc + r.b, 0);
  const sumMedals = sumGold + sumSilver + sumBronze;
  const sumGoldPts = parsed.reduce((acc, r) => acc + r.goldPts, 0);
  const sumSilverPts = parsed.reduce((acc, r) => acc + r.silverPts, 0);
  const sumBronzePts = parsed.reduce((acc, r) => acc + r.bronzePts, 0);
  const sumOtherPts = parsed.reduce((acc, r) => acc + r.otherPts, 0);
  const sumTotalPts = parsed.reduce((acc, r) => acc + r.totalPts, 0);

  if (!showMedalColumns) {
    return {
      headers: ['Rank', 'Team / House', 'Code', 'Total Championship Points'],
      rows: parsed.map(r => [r.rankStr, r.name, r.code, r.totalPts]),
      foot: parsed.length > 0 ? [['TOTAL', 'All Teams / Houses', '-', sumTotalPts]] : undefined,
      csvHeaders: ['Rank', 'Team / House', 'Code', 'Total Championship Points'],
      csvRows: [
        ...parsed.map(r => [r.rankNum, r.name, r.code, r.totalPts]),
        ...(parsed.length > 0 ? [['TOTAL', 'All Teams / Houses', '-', sumTotalPts]] : [])
      ],
      columnStyles: {
        0: { halign: 'center', fontStyle: 'bold', width: 24 },
        2: { halign: 'center', width: 28 },
        3: { halign: 'center', fontStyle: 'bold', width: 45 }
      }
    };
  }

  if (hasPointBreakdown) {
    const headers = hasOtherPts
      ? ['Rank', 'Team / House', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Gold Pts', 'Silver Pts', 'Bronze Pts', '4th+ Pts', 'Total Pts']
      : ['Rank', 'Team / House', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Gold Pts', 'Silver Pts', 'Bronze Pts', 'Total Pts'];

    const rows = parsed.map(r => (
      hasOtherPts
        ? [r.rankStr, r.teamLabel, r.g, r.s, r.b, r.medals, r.goldPts, r.silverPts, r.bronzePts, r.otherPts, r.totalPts]
        : [r.rankStr, r.teamLabel, r.g, r.s, r.b, r.medals, r.goldPts, r.silverPts, r.bronzePts, r.totalPts]
    ));

    const foot = parsed.length > 0
      ? [hasOtherPts
        ? ['TOTAL', 'All Teams / Houses', sumGold, sumSilver, sumBronze, sumMedals, sumGoldPts, sumSilverPts, sumBronzePts, sumOtherPts, sumTotalPts]
        : ['TOTAL', 'All Teams / Houses', sumGold, sumSilver, sumBronze, sumMedals, sumGoldPts, sumSilverPts, sumBronzePts, sumTotalPts]
      ]
      : undefined;

    const csvHeaders = hasOtherPts
      ? ['Rank', 'Team / House', 'Code', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Gold Pts', 'Silver Pts', 'Bronze Pts', '4th+ Place Pts', 'Total Points']
      : ['Rank', 'Team / House', 'Code', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Gold Pts', 'Silver Pts', 'Bronze Pts', 'Total Points'];

    const csvRows = [
      ...parsed.map(r => (
        hasOtherPts
          ? [r.rankNum, r.name, r.code, r.g, r.s, r.b, r.medals, r.goldPts, r.silverPts, r.bronzePts, r.otherPts, r.totalPts]
          : [r.rankNum, r.name, r.code, r.g, r.s, r.b, r.medals, r.goldPts, r.silverPts, r.bronzePts, r.totalPts]
      )),
      ...(parsed.length > 0
        ? [hasOtherPts
          ? ['TOTAL', 'All Teams / Houses', '-', sumGold, sumSilver, sumBronze, sumMedals, sumGoldPts, sumSilverPts, sumBronzePts, sumOtherPts, sumTotalPts]
          : ['TOTAL', 'All Teams / Houses', '-', sumGold, sumSilver, sumBronze, sumMedals, sumGoldPts, sumSilverPts, sumBronzePts, sumTotalPts]
        ]
        : [])
    ];

    const columnStyles = hasOtherPts
      ? {
        0: { halign: 'center', fontStyle: 'bold', width: 13 },
        1: { fontStyle: 'bold', width: 31 },
        2: { halign: 'center', width: 15 },
        3: { halign: 'center', width: 16 },
        4: { halign: 'center', width: 17 },
        5: { halign: 'center', fontStyle: 'bold', width: 18 },
        6: { halign: 'center', width: 14 },
        7: { halign: 'center', width: 15 },
        8: { halign: 'center', width: 15 },
        9: { halign: 'center', width: 13 },
        10: { halign: 'center', fontStyle: 'bold', width: 15 }
      }
      : {
        0: { halign: 'center', fontStyle: 'bold', width: 14 },
        1: { fontStyle: 'bold', width: 36 },
        2: { halign: 'center', width: 16 },
        3: { halign: 'center', width: 17 },
        4: { halign: 'center', width: 18 },
        5: { halign: 'center', fontStyle: 'bold', width: 19 },
        6: { halign: 'center', width: 15 },
        7: { halign: 'center', width: 16 },
        8: { halign: 'center', width: 15 },
        9: { halign: 'center', fontStyle: 'bold', width: 16 }
      };

    return { headers, rows, foot, csvHeaders, csvRows, columnStyles };
  }

  return {
    headers: ['Rank', 'Team / House', 'Code', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Total Points'],
    rows: parsed.map(r => [r.rankStr, r.name, r.code, r.g, r.s, r.b, r.medals, r.totalPts]),
    foot: parsed.length > 0 ? [['TOTAL', 'All Teams / Houses', '-', sumGold, sumSilver, sumBronze, sumMedals, sumTotalPts]] : undefined,
    csvHeaders: ['Rank', 'Team / House', 'Code', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Total Points'],
    csvRows: [
      ...parsed.map(r => [r.rankNum, r.name, r.code, r.g, r.s, r.b, r.medals, r.totalPts]),
      ...(parsed.length > 0 ? [['TOTAL', 'All Teams / Houses', '-', sumGold, sumSilver, sumBronze, sumMedals, sumTotalPts]] : [])
    ],
    columnStyles: {
      0: { halign: 'center', fontStyle: 'bold', width: 18 },
      1: { fontStyle: 'bold' },
      2: { halign: 'center', width: 16 },
      3: { halign: 'center', width: 20 },
      4: { halign: 'center', width: 20 },
      5: { halign: 'center', width: 22 },
      6: { halign: 'center', fontStyle: 'bold', width: 22 },
      7: { halign: 'center', fontStyle: 'bold', width: 24 }
    }
  };
};

// -------------------------------------------------------------
// 1. OVERALL CHAMPIONSHIP SHIELD REPORT
// -------------------------------------------------------------
export const exportOverallShieldPDF = ({ logData, settings, sports }) => {
  const leaderboard = Array.isArray(logData) ? logData : (logData?.leaderboard || []);
  if (!leaderboard || leaderboard.length === 0) {
    alert('No standings data available for Overall Shield report.');
    return;
  }

  const doc = createPdf();
  const orgName = settings?.org_name || 'FixtureGrid';
  const eventTitle = settings?.event_title || 'Tournament Championship';

  drawReportHeader(doc, orgName, eventTitle, 'Official Overall Championship Shield Standings', 'Combined Medal Tallies & Reconciled Points Breakdown');

  // Top Champion Banner
  const champion = leaderboard[0];
  if (champion) {
    const cg = extractGold(champion);
    const cs = extractSilver(champion);
    const cb = extractBronze(champion);
    const cm = cg + cs + cb;

    doc.setFillColor(239, 246, 255); // Blue-50
    doc.setDrawColor(191, 219, 254); // Blue-200
    doc.roundedRect(14, 43, 182, 18, 3, 3, 'FD');

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 58, 138); // Blue-900
    doc.text(`TOURNAMENT CHAMPION: ${champion.name || champion.code} (${extractTotalPoints(champion)} PTS)`, 20, 51.5);

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(37, 99, 235);
    const subBanner = cm > 0
      ? `Medals Won: ${cg} Gold + ${cs} Silver + ${cb} Bronze = ${cm} Total Medals   |   Official Aggregate Shield Winner`
      : `Official aggregate shield winner for ${eventTitle}`;
    doc.text(subBanner, 20, 57);
  }

  const shieldTable = buildOverallShieldTable(leaderboard, sports);

  runAutoTable(doc, {
    startY: 66,
    head: [shieldTable.headers],
    body: shieldTable.rows,
    foot: shieldTable.foot,
    showFoot: 'lastPage',
    theme: 'striped',
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5
    },
    footStyles: {
      fillColor: [226, 232, 240],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 7.5
    },
    styles: { fontSize: 7.5, cellPadding: 2.3 },
    columnStyles: shieldTable.columnStyles
  });

  drawSignOffBlock(doc, doc.lastAutoTable?.finalY || 180);
  doc.save(`${(eventTitle).toLowerCase().replace(/[^a-z0-9]/g, '-')}-overall-shield.pdf`);
};

export const exportOverallShieldCSV = ({ logData, sports }) => {
  const leaderboard = Array.isArray(logData) ? logData : (logData?.leaderboard || []);
  if (!leaderboard || leaderboard.length === 0) return;

  const shieldTable = buildOverallShieldTable(leaderboard, sports);
  downloadCSV('overall-championship-shield', shieldTable.csvHeaders, shieldTable.csvRows);
};

// -------------------------------------------------------------
// 2. COMPLETE MATCH FIXTURES & RESULTS DOSSIER (HEAD-TO-HEAD)
// -------------------------------------------------------------
export const exportMatchResultsPDF = ({ fixtures, events, settings, filterSport = 'All' }) => {
  const isPlacementFilter = filterSport !== 'All' && resolveSportScoringMode(filterSport) === 'placement';
  const matchOnly = (fixtures || []).filter(isHeadToHeadMatchFixture);
  if (matchOnly.length === 0 || isPlacementFilter) {
    // Intelligent fallback: if placement events exist, delegate to the Placement Event Results & Podium Ledger
    const placementFallback = (events && events.length > 0)
      ? events
      : (fixtures || []).filter(f => !isHeadToHeadMatchFixture(f));
    if (placementFallback.length > 0) {
      exportPlacementResultsLedgerPDF({ events: placementFallback, settings, filterSport });
      return;
    }
    alert(isPlacementFilter ? 'No events found for this placement discipline.' : 'No head-to-head match fixtures available to export.');
    return;
  }

  const doc = createPdf();
  const orgName = settings?.org_name || 'FixtureGrid';
  const eventTitle = settings?.event_title || 'Tournament Championship';
  const subhead = filterSport !== 'All' ? `Sport Code: ${filterSport}` : 'All Completed & Scheduled Sporting Matches';

  drawReportHeader(doc, orgName, eventTitle, 'Official Match Results & Fixtures Dossier', subhead);

  const displayList = filterSport !== 'All'
    ? matchOnly.filter(f => (f.sport_name || f.sport) === filterSport)
    : matchOnly;

  const headers = ['#', 'Round', 'Date / Time', 'Sport', 'Venue', 'Matchup', 'Score', 'Status'];
  const rows = displayList.map((f, idx) => {
    let timeStr = 'TBA';
    if (f.scheduled_at) {
      try {
        const d = new Date(f.scheduled_at);
        timeStr = d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' +
          d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      } catch { }
    }

    const matchup = `${f.team_a_name || f.team_a || 'TBD'} vs ${f.team_b_name || f.team_b || 'TBD'}`;
    const score = hasRecordedMatchScore(f) ? formatMatchScoreInline(f) : 'vs';

    return [
      idx + 1,
      f.round || `R${idx + 1}`,
      timeStr,
      f.sport_name || f.sport || '-',
      f.venue_name || f.venue || '-',
      matchup,
      score,
      (f.status || 'upcoming').toUpperCase()
    ];
  });

  runAutoTable(doc, {
    startY: 44,
    head: [headers],
    body: rows,
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 8 },
    styles: { fontSize: 7.5, cellPadding: 2.2 },
    columnStyles: {
      0: { halign: 'center', width: 10 },
      1: { halign: 'center', width: 22 },
      2: { width: 28 },
      3: { width: 22 },
      4: { width: 22 },
      6: { halign: 'center', fontStyle: 'bold', width: 16 },
      7: { halign: 'center', width: 18 }
    }
  });

  drawSignOffBlock(doc, doc.lastAutoTable?.finalY || 180);
  doc.save(`${(eventTitle).toLowerCase().replace(/[^a-z0-9]/g, '-')}-match-results.pdf`);
};

export const exportMatchResultsCSV = ({ fixtures, events, filterSport = 'All' }) => {
  const isPlacementFilter = filterSport !== 'All' && resolveSportScoringMode(filterSport) === 'placement';
  const matchOnly = (fixtures || []).filter(isHeadToHeadMatchFixture);
  if (matchOnly.length === 0 || isPlacementFilter) {
    const placementFallback = (events && events.length > 0)
      ? events
      : (fixtures || []).filter(f => !isHeadToHeadMatchFixture(f));
    if (placementFallback.length > 0) {
      exportPlacementResultsLedgerCSV({ events: placementFallback, filterSport });
      return;
    }
    return;
  }
  const headers = ['Fixture ID', 'Round', 'Scheduled Time', 'Sport', 'Venue', 'Team A', 'Team B', 'Score A', 'Score B', 'Winner', 'Status'];
  const rows = matchOnly.map(f => [
    f.id,
    f.round || '',
    f.scheduled_at || '',
    f.sport_name || f.sport || '',
    f.venue_name || f.venue || '',
    f.team_a_name || f.team_a || '',
    f.team_b_name || f.team_b || '',
    f.score_a !== null ? f.score_a : '',
    f.score_b !== null ? f.score_b : '',
    f.winner_name || f.winner_id || '',
    f.status || ''
  ]);
  downloadCSV('match-fixtures-results', headers, rows);
};

// -------------------------------------------------------------
// 2B. PLACEMENT EVENT RESULTS & PODIUM SUMMARY LEDGER
// -------------------------------------------------------------
export const exportPlacementResultsLedgerPDF = ({ events, settings, filterSport = 'All' }) => {
  if (!events || events.length === 0) {
    alert('No placement events available to export.');
    return;
  }

  const summaryTable = buildPlacementEventSummaryTable(events, { filterSport });
  if (summaryTable.rows.length === 0) {
    alert('No placement events match the selected filter.');
    return;
  }

  const doc = createPdf();
  const orgName = settings?.org_name || 'FixtureGrid';
  const eventTitle = settings?.event_title || 'Tournament Championship';

  const reportTitle = summaryTable.isResultsMode
    ? 'Official Event Results & Podium Summary'
    : 'Official Meet Program & Event Order';

  const contextParts = [];
  if (summaryTable.uniqueSports.length === 1) contextParts.push(`Discipline: ${summaryTable.uniqueSports[0]}`);
  if (summaryTable.uniqueVenues.length === 1) contextParts.push(`Venue: ${summaryTable.uniqueVenues[0]}`);
  if (summaryTable.singleDate) contextParts.push(`Date: ${summaryTable.singleDate}`);
  const subhead = contextParts.length > 0
    ? contextParts.join('   |   ')
    : 'Chronological Event-by-Event Placements & Medal Winners';

  drawReportHeader(doc, orgName, eventTitle, reportTitle, subhead);

  let startY = 44;

  // Summary Callout Box for Completed Results
  if (summaryTable.isResultsMode) {
    doc.setFillColor(248, 250, 252); // Slate-50
    doc.setDrawColor(203, 213, 225); // Slate-300
    doc.roundedRect(14, 43, 182, 16, 2.5, 2.5, 'FD');

    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(
      `COMPLETED EVENTS: ${summaryTable.completedCount}   |   PODIUM MEDALS AWARDED: ${summaryTable.goldAwarded} Gold, ${summaryTable.silverAwarded} Silver, ${summaryTable.bronzeAwarded} Bronze`,
      19,
      49.5
    );

    doc.setFontSize(7.8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    const totalPtsNote = summaryTable.totalPointsAwarded > 0
      ? `Total Championship Points Awarded Across Completed Events: ${summaryTable.totalPointsAwarded} pts   |   Listed in Chronological Event Order`
      : 'Listed in Official Chronological Event Order';
    doc.text(totalPtsNote, 19, 55.2);
    startY = 63;
  }

  runAutoTable(doc, {
    startY,
    head: [summaryTable.headers],
    body: summaryTable.rows,
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 7.6, fontStyle: 'bold' },
    styles: { fontSize: 7.3, cellPadding: 2 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: summaryTable.columnStyles,
    didParseCell: (hookData) => {
      if (summaryTable.isResultsMode && hookData.section === 'body') {
        const val = String(hookData.cell.raw || '');
        if (val && val !== '—') {
          if (hookData.column.index === summaryTable.goldColIdx) {
            hookData.cell.styles.fillColor = [254, 252, 232]; // subtle gold tint
          }
        }
      }
    }
  });

  let finalY = doc.lastAutoTable?.finalY || 180;

  // Clean footnote if any scheduled events had no results recorded (never mixed into the top as UPCOMING!)
  if (summaryTable.isResultsMode && summaryTable.pendingCount > 0) {
    const pageHeight = doc.internal.pageSize.height;
    if (finalY > pageHeight - 35) {
      doc.addPage();
      finalY = 20;
    } else {
      finalY += 6;
    }
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(100, 116, 139);
    const pendingPreview = summaryTable.pendingLabels.slice(0, 6).join(', ');
    const moreSuffix = summaryTable.pendingCount > 6 ? ` (+${summaryTable.pendingCount - 6} more)` : '';
    const noteText = `Note — Scheduled events with no results recorded (${summaryTable.pendingCount} omitted from official results): ${pendingPreview}${moreSuffix}.`;
    const wrapped = doc.splitTextToSize(noteText, 182);
    doc.text(wrapped, 14, finalY);
    finalY += wrapped.length * 4;
  }

  drawSignOffBlock(doc, finalY);
  const suffix = summaryTable.isResultsMode ? 'event-podium-summary' : 'meet-program';
  doc.save(`${(eventTitle).toLowerCase().replace(/[^a-z0-9]/g, '-')}-${suffix}.pdf`);
};

export const exportPlacementResultsLedgerCSV = ({ events, filterSport = 'All' }) => {
  if (!events || events.length === 0) return;
  const summaryTable = buildPlacementEventSummaryTable(events, { filterSport });
  if (summaryTable.csvRows.length === 0) return;
  downloadCSV(
    summaryTable.isResultsMode ? 'event-results-podium-summary' : 'meet-event-program',
    summaryTable.csvHeaders,
    summaryTable.csvRows
  );
};

// -------------------------------------------------------------
// 3. SPORT-BY-SPORT STANDINGS & MEDAL TABLES (SPORT-INTELLIGENT)
// -------------------------------------------------------------
export const exportSportStandingsPDF = ({ sportsWithStandings, settings }) => {
  if (!sportsWithStandings || sportsWithStandings.length === 0) {
    alert('No sport standings available to export.');
    return;
  }

  const doc = createPdf();
  const orgName = settings?.org_name || 'FixtureGrid';
  const eventTitle = settings?.event_title || 'Tournament Championship';

  const builtTables = sportsWithStandings.map(sp => ({
    sportName: sp.sportName || sp.name || 'Sport',
    ...buildSportStandingsTable(sp)
  }));

  const allPlacement = builtTables.every(t => t.mode === 'placement');
  const anyPlacement = builtTables.some(t => t.mode === 'placement');

  const reportTitle = allPlacement
    ? 'Official Sport Medal Tables & Placement Standings'
    : anyPlacement
      ? 'Official Sport Standings & Medal Tables'
      : 'Official Sport Standings & League Tables';

  const reportSubhead = allPlacement
    ? 'Gold, Silver, Bronze & Reconciled Points Breakdown Across All Placement Disciplines'
    : 'Sport-Intelligent Standings Across All Registered Disciplines';

  drawReportHeader(doc, orgName, eventTitle, reportTitle, reportSubhead);

  let currentY = 44;

  builtTables.forEach((tableCfg, sportIndex) => {
    if (sportIndex > 0) {
      if (currentY > 210) {
        doc.addPage();
        currentY = 20;
      } else {
        currentY += 8;
      }
    }

    // Sport Title Header with scoring mode badge
    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(37, 99, 235);
    doc.text(`${tableCfg.sportName} — ${tableCfg.modeLabel}`, 14, currentY);
    currentY += 4;

    runAutoTable(doc, {
      startY: currentY,
      head: [tableCfg.headers],
      body: tableCfg.rows.length > 0 ? tableCfg.rows : [['-', 'No standings recorded yet', ...Array(tableCfg.headers.length - 2).fill('-')]],
      foot: tableCfg.rows.length > 0 ? tableCfg.foot : undefined,
      showFoot: 'lastPage',
      theme: 'striped',
      headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255], fontSize: 7.4 },
      footStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 7.2 },
      styles: { fontSize: 7.2, cellPadding: 2 },
      columnStyles: tableCfg.columnStyles
    });

    currentY = doc.lastAutoTable?.finalY || currentY + 30;
  });

  drawSignOffBlock(doc, currentY);
  doc.save(`${(eventTitle).toLowerCase().replace(/[^a-z0-9]/g, '-')}-sport-standings.pdf`);
};

export const exportSportStandingsCSV = ({ sportsWithStandings }) => {
  if (!sportsWithStandings || sportsWithStandings.length === 0) return;

  const builtTables = sportsWithStandings.map(sp => ({
    sportName: sp.sportName || sp.name || 'Sport',
    ...buildSportStandingsTable(sp)
  }));

  const placementTables = builtTables.filter(t => t.mode === 'placement');
  const matchTables = builtTables.filter(t => t.mode !== 'placement');

  // Pure placement tournament: output ONLY placement medal headers (no Played/Won/Drawn/Lost!)
  if (placementTables.length > 0 && matchTables.length === 0) {
    const headers = placementTables[0].csvHeaders;
    const rows = [];
    placementTables.forEach(t => rows.push(...t.csvRows));
    downloadCSV('sport-medal-standings', headers, rows);
    return;
  }

  // Pure match tournament with identical headers
  if (placementTables.length === 0 && matchTables.length > 0) {
    const uniqueModes = new Set(matchTables.map(t => t.mode));
    if (uniqueModes.size === 1) {
      const headers = matchTables[0].csvHeaders;
      const rows = [];
      matchTables.forEach(t => rows.push(...t.csvRows));
      downloadCSV('sport-standings-tables', headers, rows);
      return;
    }
  }

  // Hybrid multi-paradigm tournament: output sectioned blocks so each sport sits strictly under its own scoring columns
  const multiRows = [];
  builtTables.forEach((t, idx) => {
    if (idx > 0) multiRows.push([]);
    multiRows.push([`${t.sportName.toUpperCase()} (${t.modeLabel.toUpperCase()})`]);
    multiRows.push(t.csvHeaders);
    t.csvRows.forEach(r => multiRows.push(r));
  });
  downloadCSV('sport-standings-tables', [], multiRows);
};

// -------------------------------------------------------------
// 4. ATHLETICS & AQUATICS MEET RESULTS DOSSIER (DETAILED BULLETIN)
// -------------------------------------------------------------
export const exportAthleticsMeetPDF = ({ events, settings }) => {
  if (!events || events.length === 0) {
    alert('No athletics or aquatics events available to export.');
    return;
  }

  const sortChronological = (a, b) => {
    const tA = a?.scheduled_at ? new Date(a.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER;
    const tB = b?.scheduled_at ? new Date(b.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER;
    if (tA !== tB) return tA - tB;
    return Number(a?.id || 0) - Number(b?.id || 0);
  };

  const completedEvents = (events || [])
    .filter(ev => ev && (ev.status === 'completed' || (Array.isArray(ev.results) && ev.results.length > 0)))
    .slice()
    .sort(sortChronological);
  const pendingEvents = (events || [])
    .filter(ev => ev && !(ev.status === 'completed' || (Array.isArray(ev.results) && ev.results.length > 0)))
    .slice()
    .sort(sortChronological);

  if (completedEvents.length === 0) {
    // If no events have results yet, export the clean Meet Program instead of empty "No results logged yet" boxes
    exportPlacementResultsLedgerPDF({ events, settings });
    return;
  }

  const doc = createPdf();
  const orgName = settings?.org_name || 'FixtureGrid';
  const eventTitle = settings?.event_title || 'Tournament Championship';

  drawReportHeader(
    doc,
    orgName,
    eventTitle,
    'Official Athletics & Aquatics Meet Results Bulletin',
    `Detailed Event-by-Event Placement Breakdown (${completedEvents.length} Completed Events)`
  );

  let currentY = 44;

  completedEvents.forEach((ev, evIndex) => {
    if (evIndex > 0) {
      if (currentY > 215) {
        doc.addPage();
        currentY = 20;
      } else {
        currentY += 7;
      }
    }

    const evResults = ev.results || [];
    const hasAthleteNames = evResults.some(r => String(r?.athlete_name || r?.athleteName || '').trim().length > 0);
    const hasMarks = evResults.some(r => formatAthleticMark(r) !== '-');
    const cleanName = cleanPlacementEventName(ev.name, ev.category);
    const catText = ev.category ? ` — ${ev.category}` : '';
    let timeText = '';
    if (ev.scheduled_at) {
      const d = new Date(ev.scheduled_at);
      if (!isNaN(d.getTime())) {
        timeText = ` (${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`;
      }
    }

    // Event title banner
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`Event #${evIndex + 1}: ${cleanName}${catText}${timeText}`, 14, currentY);
    currentY += 3.5;

    const headers = [
      'Place / Medal',
      ...(hasAthleteNames ? ['Individual / Athlete'] : []),
      'Team / House',
      'Code',
      ...(hasMarks ? ['Winning Mark'] : []),
      'Points Awarded'
    ];

    const rows = evResults.map(r => {
      const status = String(r.status || 'OK').toUpperCase();
      const resultText = formatAthleticMark(r);

      let placeStr = '-';
      if (status !== 'OK') {
        placeStr = status;
      } else if (r.placement) {
        const prefix = r.tied ? 'T-' : '';
        if (r.placement === 1) placeStr = `${prefix}1st [Gold]`;
        else if (r.placement === 2) placeStr = `${prefix}2nd [Silver]`;
        else if (r.placement === 3) placeStr = `${prefix}3rd [Bronze]`;
        else placeStr = `${prefix}${r.placement}th`;
      }

      return [
        placeStr,
        ...(hasAthleteNames ? [String(r.athlete_name || r.athleteName || '').trim() || '—'] : []),
        r.team_name || r.team_code || '—',
        r.team_code || '—',
        ...(hasMarks ? [resultText] : []),
        status === 'OK' && r.points ? `+${r.points} pts` : '0 pts'
      ];
    });

    const ptsColIdx = headers.length - 1;
    const codeColIdx = hasAthleteNames ? 3 : 2;
    const markColIdx = hasMarks ? codeColIdx + 1 : -1;

    runAutoTable(doc, {
      startY: currentY,
      head: [headers],
      body: rows,
      theme: 'grid',
      headStyles: { fillColor: [71, 85, 105], textColor: [255, 255, 255], fontSize: 7.8 },
      styles: { fontSize: 7.5, cellPadding: 1.9 },
      columnStyles: {
        0: { halign: 'center', fontStyle: 'bold', width: 32 },
        [hasAthleteNames ? 2 : 1]: { fontStyle: 'bold' },
        [codeColIdx]: { halign: 'center', width: 20 },
        ...(markColIdx >= 0 ? { [markColIdx]: { halign: 'center', width: 28 } } : {}),
        [ptsColIdx]: { halign: 'center', fontStyle: 'bold', width: 30 }
      }
    });

    currentY = doc.lastAutoTable?.finalY || currentY + 25;
  });

  if (pendingEvents.length > 0) {
    if (currentY > 250) {
      doc.addPage();
      currentY = 20;
    } else {
      currentY += 6;
    }
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(100, 116, 139);
    const pendingNames = pendingEvents
      .slice(0, 6)
      .map(e => `${cleanPlacementEventName(e.name, e.category)}${e.category ? ` (${e.category})` : ''}`)
      .join(', ');
    const more = pendingEvents.length > 6 ? ` (+${pendingEvents.length - 6} more)` : '';
    const note = doc.splitTextToSize(
      `Note — Scheduled events with no results recorded (${pendingEvents.length}): ${pendingNames}${more}.`,
      182
    );
    doc.text(note, 14, currentY);
    currentY += note.length * 4;
  }

  drawSignOffBlock(doc, currentY);
  doc.save(`${(eventTitle).toLowerCase().replace(/[^a-z0-9]/g, '-')}-athletics-bulletin.pdf`);
};

export const exportAthleticsMeetCSV = ({ events }) => {
  if (!events || events.length === 0) return;

  const sortedEvents = (events || [])
    .slice()
    .sort((a, b) => {
      const tA = a?.scheduled_at ? new Date(a.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER;
      const tB = b?.scheduled_at ? new Date(b.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER;
      if (tA !== tB) return tA - tB;
      return Number(a?.id || 0) - Number(b?.id || 0);
    });

  const allResults = sortedEvents.flatMap(ev => ev?.results || []);
  const hasAnyAthlete = allResults.some(r => String(r?.athlete_name || r?.athleteName || '').trim().length > 0);
  const hasAnyMarks = allResults.some(r => formatAthleticMark(r) !== '-');

  const headers = [
    'Event #',
    'Time',
    'Sport',
    'Event / Discipline',
    'Category',
    'Placement',
    'Medal',
    ...(hasAnyAthlete ? ['Individual / Athlete'] : []),
    'Team / House',
    'Code',
    ...(hasAnyMarks ? ['Winning Mark', 'Time (ms)', 'Distance (m)'] : []),
    'Points Awarded'
  ];

  const rows = [];
  let completedCounter = 0;
  sortedEvents.forEach((ev) => {
    const evResults = ev?.results || [];
    if (evResults.length === 0) return;
    completedCounter += 1;
    let timeStr = '';
    if (ev.scheduled_at) {
      const d = new Date(ev.scheduled_at);
      if (!isNaN(d.getTime())) {
        timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      }
    }
    const cleanName = cleanPlacementEventName(ev.name, ev.category);

    evResults.forEach(r => {
      const status = String(r.status || 'OK').toUpperCase();
      const medal = status === 'OK'
        ? (r.placement === 1 ? 'Gold' : r.placement === 2 ? 'Silver' : r.placement === 3 ? 'Bronze' : '')
        : status;
      rows.push([
        completedCounter,
        timeStr,
        ev.sport_name || '',
        cleanName,
        ev.category || '',
        status === 'OK' ? (r.placement || '') : status,
        medal,
        ...(hasAnyAthlete ? [String(r.athlete_name || r.athleteName || '').trim()] : []),
        r.team_name || r.team_code || '',
        r.team_code || '',
        ...(hasAnyMarks ? [formatAthleticMark(r), r.time_ms || '', r.distance_m || ''] : []),
        status === 'OK' ? (r.points || 0) : 0
      ]);
    });
  });

  if (rows.length === 0) {
    exportPlacementResultsLedgerCSV({ events });
    return;
  }
  downloadCSV('athletics-aquatics-results', headers, rows);
};

// -------------------------------------------------------------
// 4B. INDIVIDUAL MEDALS & IMMEDIATE POST-EVENT AWARDS REPORT
// -------------------------------------------------------------
export const exportIndividualMedalsPDF = ({ events, settings, filters = {} }) => {
  const aggregated = aggregateIndividualMedals(events, filters);
  const { summary, individuals, byTeam, byEvent } = aggregated;

  if (individuals.length === 0) {
    alert('No individual medal placements (1st Gold, 2nd Silver, 3rd Bronze) match the selected filters yet.');
    return;
  }

  const doc = createPdf();
  const orgName = settings?.org_name || 'FixtureGrid';
  const eventTitle = settings?.event_title || 'Tournament Championship';

  const isSingleEventCeremony = Boolean(
    filters?.eventId && filters.eventId !== 'All' && filters.eventId !== 'all' && byEvent.length === 1
  );

  // MODE A: IMMEDIATE POST-EVENT CEREMONY PRESENTATION SHEET (Single Event)
  if (isSingleEventCeremony) {
    const targetEv = byEvent[0];
    const catLabel = targetEv.category ? ` — ${targetEv.category}` : '';
    drawReportHeader(
      doc,
      orgName,
      eventTitle,
      `Immediate Post-Event Medal Presentation Sheet`,
      `${targetEv.sportName}: ${targetEv.eventName}${catLabel}`
    );

    // Event Info Callout Box
    doc.setFillColor(254, 252, 232); // Amber-50
    doc.setDrawColor(253, 224, 71); // Yellow-300
    doc.roundedRect(14, 43, 182, 20, 3, 3, 'FD');

    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(113, 63, 18); // Amber-900
    doc.text(`OFFICIAL PODIUM AWARDS: ${targetEv.eventName}${catLabel}`, 20, 51);

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(146, 64, 14);
    const venuePart = targetEv.venueName ? `Venue: ${targetEv.venueName}   |   ` : '';
    doc.text(
      `${venuePart}Sport: ${targetEv.sportName}   |   Medals to Award: ${summary.totalGold} Gold, ${summary.totalSilver} Silver, ${summary.totalBronze} Bronze`,
      20,
      58
    );

    const evHasMarks = targetEv.podium.some(p => p.mark && p.mark !== '-');
    const ceremonyHeaders = [
      'Medal / Place',
      'Recipient / Athlete',
      'Team / House',
      'Code',
      ...(evHasMarks ? ['Winning Mark'] : []),
      'Pts',
      'Awarded'
    ];
    const ceremonyRows = targetEv.podium.map(p => {
      const tiePrefix = p.tied ? 'T-' : '';
      const medalBadge = p.placement === 1
        ? `${tiePrefix}1st [GOLD]`
        : p.placement === 2
          ? `${tiePrefix}2nd [SILVER]`
          : `${tiePrefix}3rd [BRONZE]`;
      const recipientCell = p.isUnnamed ? '________________________' : p.athleteName;
      return [
        medalBadge,
        recipientCell,
        p.teamName,
        p.teamCode || '-',
        ...(evHasMarks ? [p.mark] : []),
        `+${p.points}`,
        '[   ]'
      ];
    });
    const ptsIdx = evHasMarks ? 5 : 4;
    const awardedIdx = evHasMarks ? 6 : 5;

    runAutoTable(doc, {
      startY: 69,
      head: [ceremonyHeaders],
      body: ceremonyRows,
      theme: 'grid',
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 9, fontStyle: 'bold' },
      styles: { fontSize: 9, cellPadding: 3.5 },
      columnStyles: {
        0: { halign: 'center', fontStyle: 'bold', width: 28 },
        1: { fontStyle: 'bold' },
        2: { fontStyle: 'bold' },
        3: { halign: 'center', width: 18 },
        ...(evHasMarks ? { 4: { halign: 'center', width: 25 } } : {}),
        [ptsIdx]: { halign: 'center', width: 16 },
        [awardedIdx]: { halign: 'center', fontStyle: 'bold', width: 20 }
      },
      didParseCell: (hookData) => {
        if (hookData.section === 'body') {
          const badge = String(hookData.row.raw?.[0] || '');
          if (badge.includes('GOLD')) hookData.cell.styles.fillColor = [254, 249, 195];
          else if (badge.includes('SILVER')) hookData.cell.styles.fillColor = [241, 245, 249];
          else if (badge.includes('BRONZE')) hookData.cell.styles.fillColor = [255, 237, 213];
        }
      }
    });

    let nextY = (doc.lastAutoTable?.finalY || 110) + 10;

    // Team Medal Allocation Summary for this Event (so team managers can collect if needed)
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('Team / House Medal Distribution Summary (This Event)', 14, nextY);
    nextY += 4;

    const evHasNamed = targetEv.podium.some(p => !p.isUnnamed);
    const teamDistHeaders = evHasNamed
      ? ['Team / House', 'Code', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Medal Recipients']
      : ['Team / House', 'Code', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Podium Points'];
    const teamDistRows = byTeam.map(tm => [
      tm.teamName,
      tm.teamCode || '-',
      tm.gold,
      tm.silver,
      tm.bronze,
      tm.totalMedals,
      evHasNamed
        ? tm.awardItems.map(a => `${a.athleteName} (${a.medal})`).join(', ')
        : `+${tm.totalPoints} pts`
    ]);

    runAutoTable(doc, {
      startY: nextY,
      head: [teamDistHeaders],
      body: teamDistRows,
      theme: 'striped',
      headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255], fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 2.5 },
      columnStyles: {
        0: { fontStyle: 'bold', width: 34 },
        1: { halign: 'center', width: 15 },
        2: { halign: 'center', width: 18 },
        3: { halign: 'center', width: 18 },
        4: { halign: 'center', width: 19 },
        5: { halign: 'center', fontStyle: 'bold', width: 20 }
      }
    });

    drawSignOffBlock(
      doc,
      doc.lastAutoTable?.finalY || nextY + 30,
      'AWARDS MARSHAL / PRESENTER',
      'CHIEF ADJUDICATOR / RECORDER'
    );

    const evSlug = `${targetEv.eventName}-${targetEv.category || 'awards'}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    doc.save(`${evSlug}-medal-awards-sheet.pdf`);
    return;
  }

  // MODE B: FULL / FILTERED INDIVIDUAL MEDALS TALLY & TEAM AWARDS DISTRIBUTION REPORT
  const namedIndividuals = individuals.filter(ind => !ind.isUnnamed);
  const hasNamedAthletes = namedIndividuals.length > 0;

  const filterParts = [];
  if (filters?.sportName && filters.sportName !== 'All') filterParts.push(`Sport: ${filters.sportName}`);
  if (filters?.category && filters.category !== 'All') filterParts.push(`Category: ${filters.category}`);
  if (filters?.teamCode && filters.teamCode !== 'All') filterParts.push(`Team: ${filters.teamCode}`);
  const subhead = filterParts.length > 0
    ? filterParts.join('  |  ')
    : hasNamedAthletes
      ? 'Medals Won Per Individual & Team Medal Presentation Roll'
      : 'Medals Won Per Team / House & Event-by-Event Presentation Roll';

  drawReportHeader(doc, orgName, eventTitle, 'Official Individual Medals & Awards Report', subhead);

  // Top Medalist / Leading Team Summary Banner
  const topNamed = namedIndividuals[0];
  const topTeam = byTeam[0];
  doc.setFillColor(239, 246, 255); // Blue-50
  doc.setDrawColor(191, 219, 254); // Blue-200
  doc.roundedRect(14, 43, 182, 19, 3, 3, 'FD');

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 58, 138);
  const topLeaderText = topNamed
    ? `TOP INDIVIDUAL MEDALIST: ${topNamed.athleteName} (${topNamed.teamName}) — ${topNamed.gold}G ${topNamed.silver}S ${topNamed.bronze}B (${topNamed.totalMedals} Medals)`
    : topTeam
      ? `LEADING MEDAL HOUSE / TEAM: ${topTeam.teamName}${topTeam.teamCode ? ` (${topTeam.teamCode})` : ''} — ${topTeam.gold} Gold, ${topTeam.silver} Silver, ${topTeam.bronze} Bronze (${topTeam.totalMedals} Medals)`
      : 'MEDAL AWARDS SUMMARY';
  doc.text(topLeaderText, 20, 51);

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(37, 99, 235);
  doc.text(
    hasNamedAthletes
      ? `Completed Medal Events: ${summary.eventsCount}   |   Medals Awarded: ${summary.totalGold} Gold, ${summary.totalSilver} Silver, ${summary.totalBronze} Bronze (${summary.totalMedals} Total across ${namedIndividuals.length} Named Athletes)`
      : `Completed Medal Events: ${summary.eventsCount}   |   Medals Awarded: ${summary.totalGold} Gold + ${summary.totalSilver} Silver + ${summary.totalBronze} Bronze = ${summary.totalMedals} Total Medals`,
    20,
    57.5
  );

  let currentY = 67;

  // Section 1: Named Individual Leaderboard (if swimmer/athlete names were entered) OR Reconciled Team Medal Summary
  if (hasNamedAthletes) {
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('Section I: Medals Won Per Individual (Individual Honor Roll)', 14, currentY);
    currentY += 4;

    const indHeaders = [
      'Rank', 'Individual / Athlete', 'Team / House', 'Category',
      'Gold', 'Silver', 'Bronze', 'Total', 'Pts', 'Events & Winning Marks'
    ];
    const indRows = namedIndividuals.map((ind, idx) => {
      const eventsBreakdown = ind.events
        .map(e => {
          const mShort = e.placement === 1 ? '1st [G]' : e.placement === 2 ? '2nd [S]' : '3rd [B]';
          const markPart = e.mark && e.mark !== '-' ? ` (${e.mark})` : '';
          return `${mShort} ${cleanPlacementEventName(e.eventName, e.category)}${markPart}`;
        })
        .join('; ');

      return [
        `${idx + 1}`,
        ind.athleteName,
        `${ind.teamName}${ind.teamCode ? ` (${ind.teamCode})` : ''}`,
        ind.categories.join(', ') || '-',
        ind.gold,
        ind.silver,
        ind.bronze,
        ind.totalMedals,
        ind.totalPoints,
        eventsBreakdown
      ];
    });

    runAutoTable(doc, {
      startY: currentY,
      head: [indHeaders],
      body: indRows,
      theme: 'striped',
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 7.5, fontStyle: 'bold' },
      styles: { fontSize: 7.2, cellPadding: 2 },
      columnStyles: {
        0: { halign: 'center', fontStyle: 'bold', width: 11 },
        1: { fontStyle: 'bold', width: 30 },
        2: { width: 26 },
        3: { width: 20 },
        4: { halign: 'center', fontStyle: 'bold', width: 11 },
        5: { halign: 'center', width: 12 },
        6: { halign: 'center', width: 13 },
        7: { halign: 'center', fontStyle: 'bold', width: 11 },
        8: { halign: 'center', width: 11 },
        9: { width: 37 }
      }
    });

    currentY = (doc.lastAutoTable?.finalY || currentY + 30) + 10;
  } else if (byTeam.length > 0) {
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('Section I: Team / House Medal Allocation Summary', 14, currentY);
    currentY += 4;

    const sumPts = byTeam.reduce((s, t) => s + t.totalPoints, 0);
    const tSumHeaders = ['Rank', 'Team / House', 'Code', 'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Podium Points'];
    const tSumRows = byTeam.map((tm, idx) => [
      `${idx + 1}`,
      tm.teamName,
      tm.teamCode || '-',
      tm.gold,
      tm.silver,
      tm.bronze,
      tm.totalMedals,
      tm.totalPoints
    ]);
    const tSumFoot = [['TOTAL', 'All Teams / Houses', '-', summary.totalGold, summary.totalSilver, summary.totalBronze, summary.totalMedals, sumPts]];

    runAutoTable(doc, {
      startY: currentY,
      head: [tSumHeaders],
      body: tSumRows,
      foot: tSumFoot,
      showFoot: 'lastPage',
      theme: 'striped',
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 8, fontStyle: 'bold' },
      footStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontSize: 8, fontStyle: 'bold' },
      styles: { fontSize: 8, cellPadding: 2.3 },
      columnStyles: {
        0: { halign: 'center', fontStyle: 'bold', width: 15 },
        1: { fontStyle: 'bold' },
        2: { halign: 'center', width: 18 },
        3: { halign: 'center', width: 22 },
        4: { halign: 'center', width: 22 },
        5: { halign: 'center', width: 23 },
        6: { halign: 'center', fontStyle: 'bold', width: 24 },
        7: { halign: 'center', fontStyle: 'bold', width: 24 }
      }
    });

    currentY = (doc.lastAutoTable?.finalY || currentY + 30) + 10;
  }

  // Section 2: Medals Grouped by Team / House (For Awarding Individual Medals to Various Teams)
  if (byTeam.length > 0) {
    if (currentY > 215) {
      doc.addPage();
      currentY = 20;
    }

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('Section II: Medals by Team / House (Team Awards Distribution Sheet)', 14, currentY);
    currentY += 5;

    byTeam.forEach((tm, tIdx) => {
      if (tIdx > 0 && currentY > 225) {
        doc.addPage();
        currentY = 20;
      }

      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(37, 99, 235);
      doc.text(
        `${tm.teamName}${tm.teamCode ? ` (${tm.teamCode})` : ''} — ${tm.gold} Gold, ${tm.silver} Silver, ${tm.bronze} Bronze (${tm.totalMedals} Medals to Present)`,
        14,
        currentY
      );
      currentY += 3.5;

      const tmHasNamed = tm.awardItems.some(a => !a.isUnnamed);
      const tmHasMarks = tm.awardItems.some(a => a.mark && a.mark !== '-');

      const tmHeaders = [
        'Medal',
        ...(tmHasNamed ? ['Individual / Athlete'] : ['Recipient Name (Write-In)']),
        'Event / Discipline',
        'Category',
        ...(tmHasMarks ? ['Winning Mark'] : []),
        'Pts',
        'Awarded'
      ];

      const tmRows = tm.awardItems.map(item => [
        item.placement === 1 ? '1st [GOLD]' : item.placement === 2 ? '2nd [SILVER]' : '3rd [BRONZE]',
        tmHasNamed ? (item.isUnnamed ? '—' : item.athleteName) : '____________________',
        cleanPlacementEventName(item.eventName, item.category),
        item.category || '-',
        ...(tmHasMarks ? [item.mark] : []),
        `+${item.points}`,
        '[   ]'
      ]);

      const ptsIdx = tmHeaders.length - 2;
      const awdIdx = tmHeaders.length - 1;

      runAutoTable(doc, {
        startY: currentY,
        head: [tmHeaders],
        body: tmRows,
        theme: 'grid',
        headStyles: { fillColor: [71, 85, 105], textColor: [255, 255, 255], fontSize: 7.5 },
        styles: { fontSize: 7.5, cellPadding: 2 },
        columnStyles: {
          0: { halign: 'center', fontStyle: 'bold', width: 25 },
          1: { fontStyle: tmHasNamed ? 'bold' : 'normal', width: 38 },
          2: { fontStyle: 'bold' },
          3: { width: 28 },
          ...(tmHasMarks ? { 4: { halign: 'center', width: 20 } } : {}),
          [ptsIdx]: { halign: 'center', width: 14 },
          [awdIdx]: { halign: 'center', fontStyle: 'bold', width: 16 }
        }
      });

      currentY = (doc.lastAutoTable?.finalY || currentY + 20) + 6;
    });
  }

  drawSignOffBlock(
    doc,
    currentY,
    'AWARDS MARSHAL / PRESENTER',
    'HEAD OF SPORTS / ADJUDICATOR'
  );
  doc.save(`${(eventTitle).toLowerCase().replace(/[^a-z0-9]/g, '-')}-individual-medals-report.pdf`);
};

export const exportIndividualMedalsCSV = ({ events, filters = {} }) => {
  const { individuals } = aggregateIndividualMedals(events, filters);
  if (individuals.length === 0) {
    alert('No individual medalists available to export.');
    return;
  }

  const headers = [
    'Rank', 'Individual / Athlete', 'Team / House', 'Team Code', 'Categories', 'Sports',
    'Gold (1st)', 'Silver (2nd)', 'Bronze (3rd)', 'Total Medals', 'Total Points', 'Winning Events & Marks'
  ];

  const rows = individuals.map((ind, idx) => [
    idx + 1,
    ind.athleteName,
    ind.teamName,
    ind.teamCode || '',
    ind.categories.join('; '),
    ind.sports.join('; '),
    ind.gold,
    ind.silver,
    ind.bronze,
    ind.totalMedals,
    ind.totalPoints,
    ind.events
      .map(e => `${e.medal} - ${e.eventName}${e.category ? ` (${e.category})` : ''}${e.mark && e.mark !== '-' ? `: ${e.mark}` : ''}`)
      .join(' | ')
  ]);

  downloadCSV('individual-medals-awards-report', headers, rows);
};

// -------------------------------------------------------------
// 5. TOP SCORERS & MVP HONORS REPORT
// -------------------------------------------------------------
export const exportTopScorersPDF = ({ scorers, settings }) => {
  if (!scorers || scorers.length === 0) {
    alert('No player scoring statistics available to export.');
    return;
  }

  const doc = createPdf();
  const orgName = settings?.org_name || 'FixtureGrid';
  const eventTitle = settings?.event_title || 'Tournament Championship';

  drawReportHeader(doc, orgName, eventTitle, 'Official Player Scoring Honors & Golden Boot Leaders', 'Top Individual Performers Ranked by Points / Goals');

  const headers = ['Rank', 'Player Name', 'Jersey #', 'Team / House', 'Sport', 'Matches Logged', 'Points / Goals'];
  const rows = scorers.map((s, idx) => [
    idx === 0 ? '1st [Golden Boot]' : `${idx + 1}`,
    s.player_name || s.name || 'Athlete',
    s.jersey_number || '-',
    s.team_name || s.team_code || '-',
    s.sport_name || '-',
    s.matches_played || '-',
    s.total_points || s.points || 0
  ]);

  runAutoTable(doc, {
    startY: 44,
    head: [headers],
    body: rows,
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 8.5 },
    styles: { fontSize: 8, cellPadding: 2.5 },
    columnStyles: {
      0: { halign: 'center', fontStyle: 'bold', width: 35 },
      2: { halign: 'center', width: 20 },
      5: { halign: 'center', width: 28 },
      6: { halign: 'center', fontStyle: 'bold', width: 28 }
    }
  });

  drawSignOffBlock(doc, doc.lastAutoTable?.finalY || 180);
  doc.save(`${(eventTitle).toLowerCase().replace(/[^a-z0-9]/g, '-')}-top-scorers.pdf`);
};

export const exportTopScorersCSV = ({ scorers }) => {
  if (!scorers || scorers.length === 0) return;
  const headers = ['Rank', 'Player Name', 'Jersey #', 'Team', 'Sport', 'Total Points / Goals'];
  const rows = scorers.map((s, idx) => [
    idx + 1,
    s.player_name || s.name || '',
    s.jersey_number || '',
    s.team_name || s.team_code || '',
    s.sport_name || '',
    s.total_points || s.points || 0
  ]);
  downloadCSV('top-scorers-honors', headers, rows);
};

// -------------------------------------------------------------
// 6. SCOREKEEPER AUDIT TRAIL
// -------------------------------------------------------------
export const exportAuditTrailCSV = ({ logs }) => {
  if (!logs || logs.length === 0) {
    alert('No scorekeeper audit logs available.');
    return;
  }
  const headers = ['Timestamp', 'Sport', 'Round', 'Matchup', 'Previous Score', 'Updated Score', 'Official Name', 'Official Email'];
  const rows = logs.map(l => [
    l.changed_at ? new Date(l.changed_at).toISOString() : '',
    l.sport_name || '',
    l.round || '',
    `${l.team_a_name || ''} vs ${l.team_b_name || ''}`,
    `${l.old_score_a ?? '-'} - ${l.old_score_b ?? '-'}`,
    `${l.new_score_a ?? '-'} - ${l.new_score_b ?? '-'}`,
    l.changed_by_name || '',
    l.changed_by_email || ''
  ]);
  downloadCSV('scorekeeper-audit-log', headers, rows);
};

// -------------------------------------------------------------
// 7. INDIVIDUAL SCHOOL DELEGATION REPORT CARD
// -------------------------------------------------------------
export const exportTeamDelegationPDF = ({ team, fixtures, athleticsEvents, logData, settings, sports }) => {
  if (!team) return;
  const doc = createPdf();
  const orgName = settings?.org_name || 'FixtureGrid';
  const eventTitle = settings?.event_title || 'Tournament Championship';

  drawReportHeader(doc, orgName, eventTitle, `Official Delegation Performance Dossier: ${team.name} (${team.code})`, 'Comprehensive School Report Card Across All Sporting Disciplines');

  // Match Fixtures stats (strictly head-to-head match sports, never placement heats)
  const realMatchFixtures = (fixtures || []).filter(isHeadToHeadMatchFixture);
  const teamFixtures = realMatchFixtures.filter(f =>
    f.team_a_id === team.id ||
    f.team_b_id === team.id ||
    (f.team_a_code && team.code && f.team_a_code.toUpperCase() === team.code.toUpperCase()) ||
    (f.team_b_code && team.code && f.team_b_code.toUpperCase() === team.code.toUpperCase())
  );
  const played = teamFixtures.filter(f => f.status === 'completed' || f.status === 'draw');
  const won = played.filter(f => f.winner_id === team.id);
  const drawn = played.filter(f => f.status === 'draw');
  const lost = played.filter(f => f.winner_id && f.winner_id !== team.id);

  // Athletics / Swimming Meet Results (sorted chronologically by event schedule)
  const sortedAthEvents = (athleticsEvents || [])
    .slice()
    .sort((a, b) => {
      const tA = a?.scheduled_at ? new Date(a.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER;
      const tB = b?.scheduled_at ? new Date(b.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER;
      if (tA !== tB) return tA - tB;
      return Number(a?.id || 0) - Number(b?.id || 0);
    });

  const teamAthleticsResults = [];
  sortedAthEvents.forEach(ev => {
    (ev.results || []).forEach(r => {
      const matchTeam = (r.team_id && r.team_id === team.id) ||
        (r.team_code && team.code && r.team_code.toUpperCase() === team.code.toUpperCase()) ||
        (r.team_name && team.name && r.team_name.toLowerCase() === team.name.toLowerCase());
      if (matchTeam) {
        const status = String(r.status || 'OK').toUpperCase();
        const rawAthlete = String(r.athlete_name || r.athleteName || '').trim();
        let timeLabel = '—';
        if (ev.scheduled_at) {
          const d = new Date(ev.scheduled_at);
          if (!isNaN(d.getTime())) {
            timeLabel = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          }
        }
        teamAthleticsResults.push({
          eventName: cleanPlacementEventName(ev.name || 'Event', ev.category),
          category: ev.category || '',
          sportName: ev.sport_name || 'Athletics/Aquatics',
          timeLabel,
          athleteName: rawAthlete,
          hasNamedAthlete: rawAthlete.length > 0,
          placement: status === 'OK' ? r.placement : null,
          status,
          tied: !!r.tied,
          time_ms: r.time_ms,
          distance_m: r.distance_m,
          points: status === 'OK' ? (r.points || 0) : 0
        });
      }
    });
  });

  const goldCount = teamAthleticsResults.filter(r => r.status === 'OK' && r.placement === 1).length;
  const silverCount = teamAthleticsResults.filter(r => r.status === 'OK' && r.placement === 2).length;
  const bronzeCount = teamAthleticsResults.filter(r => r.status === 'OK' && r.placement === 3).length;
  const totalPlacementPts = teamAthleticsResults.reduce((acc, r) => acc + (Number(r.points) || 0), 0);

  // Named individual medalists for this team (only shown when individual athlete names were recorded)
  const { individuals: teamIndividualMedalists } = aggregateIndividualMedals(athleticsEvents || [], {
    teamCode: team.code || team.id
  });
  const namedTeamMedalists = teamIndividualMedalists.filter(ind => !ind.isUnnamed);

  // Overall Standings info
  const leaderboardArr = Array.isArray(logData) ? logData : (logData?.leaderboard || []);
  const teamOverall = leaderboardArr.find(l =>
    (l.code && team.code && l.code.toUpperCase() === team.code.toUpperCase()) ||
    (l.id && l.id === team.id) ||
    (l.name && team.name && l.name.toLowerCase() === team.name.toLowerCase())
  );

  const totalPoints = teamOverall ? extractTotalPoints(teamOverall) : totalPlacementPts;
  const overallRank = teamOverall?.rank || (leaderboardArr.indexOf(teamOverall) >= 0 ? leaderboardArr.indexOf(teamOverall) + 1 : null);

  const configuredHasMatches = Array.isArray(sports) && sports.length > 0
    ? sports.some(s => resolveSportScoringMode(s) !== 'placement')
    : (realMatchFixtures.length > 0);
  const configuredHasPlacements = Array.isArray(sports) && sports.length > 0
    ? sports.some(s => resolveSportScoringMode(s) === 'placement')
    : (athleticsEvents && athleticsEvents.length > 0);

  const hasMatches = teamFixtures.length > 0;
  const hasPlacements = teamAthleticsResults.length > 0;

  // Header Summary Card (strictly sport-aware: no W/D/L shown for placement-only tournaments!)
  doc.setFillColor(248, 250, 252); // Slate-50
  doc.setDrawColor(226, 232, 240); // Slate-200
  doc.roundedRect(14, 43, 182, 22, 2, 2, 'FD');

  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  const rankStr = overallRank ? `Rank #${overallRank} — ` : '';
  doc.text(`Championship Standing: ${rankStr}${totalPoints} Total Points Accumulated`, 20, 51);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);

  const totalDelegationMedals = goldCount + silverCount + bronzeCount;
  let summaryLine = '';
  if ((hasPlacements || configuredHasPlacements) && !hasMatches && !configuredHasMatches) {
    summaryLine = `Events Contested: ${teamAthleticsResults.length}   |   Gold: ${goldCount} + Silver: ${silverCount} + Bronze: ${bronzeCount} = ${totalDelegationMedals} Total Medals`;
  } else if ((hasMatches || configuredHasMatches) && !hasPlacements && !configuredHasPlacements) {
    summaryLine = `Matches Contested: ${played.length}   |   Won: ${won.length}   |   Drawn: ${drawn.length}   |   Lost: ${lost.length}`;
  } else {
    summaryLine = `Matches: ${played.length} (W:${won.length} D:${drawn.length} L:${lost.length})   |   Medals: ${goldCount}G + ${silverCount}S + ${bronzeCount}B = ${totalDelegationMedals} Total`;
  }
  doc.text(summaryLine, 20, 59);

  let currentY = 70;

  // 1. Individual Medal Winners for this Delegation (shown when named individual athletes exist)
  if (namedTeamMedalists.length > 0) {
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('Individual Medal Winners (Delegation Honor Roll)', 14, currentY);
    currentY += 4;

    const medHeaders = ['#', 'Individual / Athlete', 'Category', 'Gold', 'Silver', 'Bronze', 'Total Medals', 'Winning Events'];
    const medRows = namedTeamMedalists.map((ind, idx) => [
      idx + 1,
      ind.athleteName,
      ind.categories.join(', ') || '-',
      ind.gold,
      ind.silver,
      ind.bronze,
      ind.totalMedals,
      ind.events.map(e => `${e.medal}: ${e.eventName}`).join('; ')
    ]);

    runAutoTable(doc, {
      startY: currentY,
      head: [medHeaders],
      body: medRows,
      theme: 'striped',
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontSize: 7.5 },
      styles: { fontSize: 7.5, cellPadding: 2 },
      columnStyles: {
        0: { halign: 'center', width: 9 },
        1: { fontStyle: 'bold', width: 36 },
        2: { width: 22 },
        3: { halign: 'center', width: 12 },
        4: { halign: 'center', width: 13 },
        5: { halign: 'center', width: 14 },
        6: { halign: 'center', fontStyle: 'bold', width: 20 }
      }
    });

    currentY = (doc.lastAutoTable?.finalY || currentY + 25) + 8;
  }

  // 2. Athletics & Swimming Meet Results Section (data-aware columns: omits empty Athlete / Mark columns)
  if (hasPlacements || (configuredHasPlacements && !configuredHasMatches)) {
    if (currentY > 220) {
      doc.addPage();
      currentY = 20;
    }

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`Event-by-Event Placement Record — ${team.name} (${team.code})`, 14, currentY);
    currentY += 4;

    const showAthleteCol = teamAthleticsResults.some(r => r.hasNamedAthlete);
    const showMarkCol = teamAthleticsResults.some(r => formatAthleticMark(r) !== '-');

    const athHeaders = [
      '#',
      'Time',
      'Event / Discipline',
      'Category',
      ...(showAthleteCol ? ['Individual / Athlete'] : []),
      'Placement / Medal',
      ...(showMarkCol ? ['Winning Mark'] : []),
      'Points'
    ];

    const athRows = teamAthleticsResults.map((r, idx) => {
      const resultText = formatAthleticMark(r);
      let placeStr = '-';
      if (r.status !== 'OK') {
        placeStr = r.status;
      } else if (r.placement) {
        const tiePrefix = r.tied ? 'T-' : '';
        if (r.placement === 1) placeStr = `${tiePrefix}1st [Gold]`;
        else if (r.placement === 2) placeStr = `${tiePrefix}2nd [Silver]`;
        else if (r.placement === 3) placeStr = `${tiePrefix}3rd [Bronze]`;
        else placeStr = `${tiePrefix}${r.placement}th`;
      }

      return [
        idx + 1,
        r.timeLabel,
        r.eventName,
        r.category || '-',
        ...(showAthleteCol ? [r.athleteName || '—'] : []),
        placeStr,
        ...(showMarkCol ? [resultText] : []),
        r.points ? `+${r.points} pts` : '0 pts'
      ];
    });

    const placeColIdx = showAthleteCol ? 5 : 4;
    const ptsColIdx = athHeaders.length - 1;

    runAutoTable(doc, {
      startY: currentY,
      head: [athHeaders],
      body: athRows.length > 0 ? athRows : [['-', '—', 'No placement event results recorded for this delegation yet', ...Array(athHeaders.length - 3).fill('—')]],
      theme: 'grid',
      headStyles: { fillColor: [71, 85, 105], textColor: [255, 255, 255], fontSize: 7.8 },
      styles: { fontSize: 7.4, cellPadding: 2 },
      columnStyles: {
        0: { halign: 'center', width: 10 },
        1: { width: 20 },
        2: { fontStyle: 'bold' },
        [placeColIdx]: { halign: 'center', fontStyle: 'bold', width: 28 },
        ...(showMarkCol ? { [placeColIdx + 1]: { halign: 'center', width: 25 } } : {}),
        [ptsColIdx]: { halign: 'center', fontStyle: 'bold', width: 22 }
      }
    });

    currentY = (doc.lastAutoTable?.finalY || currentY + 30) + 10;
  }

  // 3. Ball / Match Sports Fixtures Section (ONLY if team has matches OR tournament actually has match sports)
  if (hasMatches || configuredHasMatches) {
    if (currentY > 220) {
      doc.addPage();
      currentY = 20;
    }

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('Tournament Match Schedule & Official Results', 14, currentY);
    currentY += 4;

    const headers = ['#', 'Sport', 'Round', 'Opponent', 'Result', 'Final Score', 'Venue'];
    const rows = teamFixtures.map((f, idx) => {
      const isTeamA = f.team_a_id === team.id || (f.team_a_code && team.code && f.team_a_code.toUpperCase() === team.code.toUpperCase());
      const opponent = isTeamA ? (f.team_b_name || f.team_b) : (f.team_a_name || f.team_a);
      const myScore = isTeamA ? f.score_a : f.score_b;
      const oppScore = isTeamA ? f.score_b : f.score_a;

      let result = 'Scheduled';
      if (f.status === 'completed' || f.status === 'draw') {
        if (f.winner_id === team.id) result = 'WIN';
        else if (f.status === 'draw') result = 'DRAW';
        else result = 'LOSS';
      }

      const scoreStr = hasRecordedMatchScore(f)
        ? formatMatchScoreInline(f)
        : (myScore !== null && oppScore !== null ? `${myScore} - ${oppScore}` : 'vs');

      return [
        idx + 1,
        f.sport_name || f.sport || '-',
        f.round || '-',
        opponent || '-',
        result,
        scoreStr,
        f.venue_name || f.venue || '-'
      ];
    });

    runAutoTable(doc, {
      startY: currentY,
      head: [headers],
      body: rows.length > 0 ? rows : [['-', 'No match fixtures recorded for this team', '-', '-', '-', '-', '-']],
      theme: 'grid',
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 8 },
      styles: { fontSize: 7.5, cellPadding: 2.2 },
      columnStyles: {
        0: { halign: 'center', width: 10 },
        4: { halign: 'center', fontStyle: 'bold', width: 20 },
        5: { halign: 'center', fontStyle: 'bold', width: 22 }
      }
    });

    currentY = doc.lastAutoTable?.finalY || currentY + 30;
  }

  drawSignOffBlock(doc, currentY);
  doc.save(`${(team.code || team.name || 'team').toLowerCase().replace(/[^a-z0-9]/g, '-')}-delegation-dossier.pdf`);
};

// -------------------------------------------------------------
// 8. MASTER ALL-IN-ONE POST-TOURNAMENT PACK (Combined PDF)
// -------------------------------------------------------------
export const exportMasterTournamentPack = ({ settings, logData, fixtures, sportsWithStandings, athleticsEvents, topScorers }) => {
  const doc = createPdf();
  const orgName = settings?.org_name || 'FixtureGrid';
  const eventTitle = settings?.event_title || 'Tournament Championship';

  // PAGE 1: Executive Summary & Overall Championship
  drawReportHeader(doc, orgName, eventTitle, 'Official Post-Tournament Master Dossier', 'Volume 1: Complete Executive Results, Standings & Individual Honors');

  const masterLeaderboard = Array.isArray(logData) ? logData : (logData?.leaderboard || []);
  const champion = masterLeaderboard[0];
  if (champion) {
    const cg = extractGold(champion);
    const cs = extractSilver(champion);
    const cb = extractBronze(champion);
    const cm = cg + cs + cb;

    doc.setFillColor(239, 246, 255);
    doc.setDrawColor(191, 219, 254);
    doc.roundedRect(14, 43, 182, 18, 3, 3, 'FD');

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 58, 138);
    doc.text(`TOURNAMENT CHAMPION: ${champion.name || champion.code} (${extractTotalPoints(champion)} PTS)`, 20, 51.5);

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(37, 99, 235);
    const subBanner = cm > 0
      ? `Medals Won: ${cg} Gold + ${cs} Silver + ${cb} Bronze = ${cm} Total Medals   |   Official Aggregate Shield Winner`
      : `Official aggregate shield winner across all sporting codes`;
    doc.text(subBanner, 20, 57);
  }

  if (masterLeaderboard.length > 0) {
    const shieldTable = buildOverallShieldTable(masterLeaderboard, sportsWithStandings || []);

    runAutoTable(doc, {
      startY: 66,
      head: [shieldTable.headers],
      body: shieldTable.rows,
      foot: shieldTable.foot,
      showFoot: 'lastPage',
      theme: 'striped',
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 7.5 },
      footStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 7.4 },
      styles: { fontSize: 7.4, cellPadding: 2.1 },
      columnStyles: shieldTable.columnStyles
    });
  }

  // SECTION II: Sport-Intelligent Standings & Medal Tables
  if (sportsWithStandings && sportsWithStandings.length > 0) {
    doc.addPage();
    const builtTables = sportsWithStandings.map(sp => ({
      sportName: sp.sportName || sp.name || 'Sport',
      ...buildSportStandingsTable(sp)
    }));
    const allPlacement = builtTables.every(t => t.mode === 'placement');

    drawReportHeader(
      doc,
      orgName,
      eventTitle,
      allPlacement
        ? 'Section II: Sport-by-Sport Medal & Placement Tables'
        : 'Section II: Sport-by-Sport Standings & Medal Tables'
    );

    let currentY = 44;
    builtTables.forEach((spTable, idx) => {
      if (idx > 0 && currentY > 210) {
        doc.addPage();
        currentY = 20;
      }

      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(37, 99, 235);
      doc.text(`${spTable.sportName} — ${spTable.modeLabel}`, 14, currentY);
      currentY += 4;

      runAutoTable(doc, {
        startY: currentY,
        head: [spTable.headers],
        body: spTable.rows,
        foot: spTable.rows.length > 0 ? spTable.foot : undefined,
        showFoot: 'lastPage',
        theme: 'striped',
        headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255], fontSize: 7.3 },
        footStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 7 },
        styles: { fontSize: 7, cellPadding: 1.8 },
        columnStyles: spTable.columnStyles
      });

      currentY = (doc.lastAutoTable?.finalY || currentY + 25) + 8;
    });
  }

  // SECTION III (Placement Events): Compact Event-by-Event Podium Summary & Named Individual Honor Roll
  if (athleticsEvents && athleticsEvents.length > 0) {
    const { individuals } = aggregateIndividualMedals(athleticsEvents, {});
    const namedIndividuals = individuals.filter(ind => !ind.isUnnamed);
    const podiumSummary = buildPlacementEventSummaryTable(athleticsEvents);

    doc.addPage();
    drawReportHeader(
      doc,
      orgName,
      eventTitle,
      podiumSummary.isResultsMode
        ? 'Section III: Official Event Results & Podium Summary'
        : 'Section III: Official Meet Event Program',
      podiumSummary.isResultsMode
        ? `${podiumSummary.completedCount} Completed Events — Chronological Podium & Placement Ledger`
        : 'Scheduled Event Order'
    );

    let currentY = 44;

    if (namedIndividuals.length > 0) {
      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text('Medals Won Per Individual (Honor Roll)', 14, currentY);
      currentY += 4;

      const indHeaders = ['Rank', 'Individual / Athlete', 'Team / House', 'Category', 'Gold', 'Silver', 'Bronze', 'Total', 'Pts'];
      const indRows = namedIndividuals.map((ind, idx) => [
        `${idx + 1}`,
        ind.athleteName,
        `${ind.teamName}${ind.teamCode ? ` (${ind.teamCode})` : ''}`,
        ind.categories.join(', ') || '-',
        ind.gold,
        ind.silver,
        ind.bronze,
        ind.totalMedals,
        ind.totalPoints
      ]);

      runAutoTable(doc, {
        startY: currentY,
        head: [indHeaders],
        body: indRows,
        theme: 'striped',
        headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontSize: 7.5 },
        styles: { fontSize: 7.2, cellPadding: 1.8 }
      });

      currentY = (doc.lastAutoTable?.finalY || currentY + 25) + 8;
      if (currentY > 215) {
        doc.addPage();
        currentY = 20;
      }
    }

    if (podiumSummary.rows.length > 0) {
      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(
        podiumSummary.isResultsMode
          ? 'Chronological Event-by-Event Podium & Placement Ledger'
          : 'Scheduled Meet Program',
        14,
        currentY
      );
      currentY += 4;

      runAutoTable(doc, {
        startY: currentY,
        head: [podiumSummary.headers],
        body: podiumSummary.rows,
        theme: 'grid',
        headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 7.4, fontStyle: 'bold' },
        styles: { fontSize: 7.1, cellPadding: 1.9 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: podiumSummary.columnStyles
      });

      currentY = doc.lastAutoTable?.finalY || currentY + 30;

      if (podiumSummary.isResultsMode && podiumSummary.pendingCount > 0) {
        if (currentY > 255) {
          doc.addPage();
          currentY = 20;
        } else {
          currentY += 5;
        }
        doc.setFontSize(7.4);
        doc.setFont('helvetica', 'italic');
        doc.setTextColor(100, 116, 139);
        const pendingPreview = podiumSummary.pendingLabels.slice(0, 6).join(', ');
        const moreSuffix = podiumSummary.pendingCount > 6 ? ` (+${podiumSummary.pendingCount - 6} more)` : '';
        const note = doc.splitTextToSize(
          `Note — Scheduled events with no results recorded (${podiumSummary.pendingCount} omitted from official results): ${pendingPreview}${moreSuffix}.`,
          182
        );
        doc.text(note, 14, currentY);
        currentY += note.length * 4;
      }
    }
  }

  // SECTION IV (Match Fixtures): Complete Match Fixtures & Scores (ONLY if true head-to-head match fixtures exist)
  const masterMatchFixtures = (fixtures || []).filter(isHeadToHeadMatchFixture);
  if (masterMatchFixtures.length > 0) {
    doc.addPage();
    const sectionNum = athleticsEvents && athleticsEvents.length > 0 ? 'Section IV' : 'Section III';
    drawReportHeader(doc, orgName, eventTitle, `${sectionNum}: Complete Match Fixtures & Scores`);

    const fixHeaders = ['#', 'Round', 'Sport', 'Venue', 'Matchup', 'Score', 'Status'];
    const fixRows = masterMatchFixtures.map((f, idx) => [
      idx + 1,
      f.round || `R${idx + 1}`,
      f.sport_name || f.sport || '-',
      f.venue_name || f.venue || '-',
      `${f.team_a_name || f.team_a || 'TBD'} vs ${f.team_b_name || f.team_b || 'TBD'}`,
      hasRecordedMatchScore(f) ? formatMatchScoreInline(f) : 'vs',
      (f.status || 'upcoming').toUpperCase()
    ]);

    runAutoTable(doc, {
      startY: 44,
      head: [fixHeaders],
      body: fixRows,
      theme: 'grid',
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 7.5 },
      styles: { fontSize: 7, cellPadding: 2 }
    });
  }

  // Final Sign-off on last page
  drawSignOffBlock(doc, doc.lastAutoTable?.finalY || 180);

  doc.save(`${(eventTitle).toLowerCase().replace(/[^a-z0-9]/g, '-')}-master-tournament-pack.pdf`);
};
