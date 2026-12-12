import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { downloadCSV, formatAthleticMark } from './tournamentReports.js';

// Safe instantiation of jsPDF
const createPdf = (orientation = 'portrait', pageSize = 'a4') => {
  if (typeof jsPDF === 'function') {
    return new jsPDF(orientation, 'mm', pageSize);
  }
  if (jsPDF && typeof jsPDF.default === 'function') {
    return new jsPDF.default(orientation, 'mm', pageSize);
  }
  return new jsPDF(orientation, 'mm', pageSize);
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

function getOrdinal(n) {
  const num = Number(n);
  if (!num || isNaN(num)) return '';
  const s = ['th', 'st', 'nd', 'rd'];
  const v = num % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
}

export function parseCategoryMetaClient(rawCategory) {
  const cat = String(rawCategory || '').trim();
  if (!cat) return { gender: 'OPEN', ageCategory: 'Open' };

  const isGirls = /\b(girls?|female|women|ladies)\b/i.test(cat);
  const isBoys = /\b(boys?|male|men)\b/i.test(cat) && !isGirls;
  const isMixed = /\b(mixed|co-?ed)\b/i.test(cat);
  const gender = isGirls ? 'GIRLS' : (isBoys ? 'BOYS' : (isMixed ? 'MIXED' : 'OPEN'));

  const uMatch = cat.match(/\b(U\d{1,2})\b/i);
  if (uMatch) return { gender, ageCategory: uMatch[1].toUpperCase() };

  const underMatch = cat.match(/\bUnder\s+(\d{1,2})\b/i);
  if (underMatch) return { gender, ageCategory: `U${underMatch[1]}` };

  const stripped = cat
    .replace(/\b(boys?|girls?|male|female|men|women|ladies|mixed|co-?ed)\b/gi, '')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { gender, ageCategory: stripped || 'Open' };
}

function matchesGenderFilterClient(parsedGender, rawCat, filterGender) {
  if (!filterGender || filterGender === 'all') return true;
  const fg = String(filterGender).toLowerCase().trim();
  if (fg === 'boys' || fg === 'male') return parsedGender === 'BOYS';
  if (fg === 'girls' || fg === 'female') return parsedGender === 'GIRLS';
  if (fg === 'mixed') return parsedGender === 'MIXED';
  return parsedGender.toLowerCase() === fg || String(rawCat || '').toLowerCase().includes(fg);
}

function matchesAgeFilterClient(parsedAge, rawCat, filterAge) {
  if (!filterAge || filterAge === 'all') return true;
  const fa = String(filterAge).toLowerCase().trim();
  return (
    String(parsedAge || '').toLowerCase() === fa ||
    String(rawCat || '').toLowerCase().includes(fa)
  );
}

function matchesStatusFilterClient(rawStatus, filterStatus) {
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

/**
 * Client-side fallback data builder using live React Query tournament state
 * Guarantees custom reports ALWAYS populate rows even if backend preview is empty
 */
export function buildCustomReportRowsFromLocalData({
  dataSource,
  filters = {},
  columns = [],
  groupBy = 'none',
  athleticsEvents = [],
  matchFixtures = [],
  logLeaderboard = [],
  teams = []
}) {
  const colKeys = Array.isArray(columns) ? columns.map(c => c.key) : [];

  if (dataSource === 'placement_events') {
    const out = [];
    let evtNum = 1;
    (athleticsEvents || []).forEach(ev => {
      const curEvtNum = evtNum++;
      if (filters.sportId && filters.sportId !== 'all' && String(ev.sport_id) !== String(filters.sportId)) return;
      if (!matchesStatusFilterClient(ev.status, filters.status)) return;
      const { gender, ageCategory } = parseCategoryMetaClient(ev.category);
      if (!matchesGenderFilterClient(gender, ev.category, filters.gender)) return;
      if (!matchesAgeFilterClient(ageCategory, ev.category, filters.ageCategory)) return;

      const results = Array.isArray(ev.results) && ev.results.length > 0 ? ev.results : [null];
      results.forEach((r, idx) => {
        if (r && filters.teamId && filters.teamId !== 'all' && String(r.team_id) !== String(filters.teamId)) return;
        const mark = r ? formatAthleticMark(r) : '-';
        const place = r && Number(r.placement) > 0 ? `${r.placement}${getOrdinal(r.placement)}` : '-';
        const pts = r && r.points != null ? Number(r.points) : 0;
        const teamName = r ? (r.team_name || r.teamName || r.team_code || 'All Houses') : 'All Houses';
        const rawAthlete = r ? String(r.athlete_name || r.athleteName || '').trim() : '';

        out.push({
          event_number: curEvtNum,
          event_name: ev.name || 'Event',
          sport_name: ev.sport_name || ev.sport || 'Swimming / Athletics',
          venue_name: ev.venue_name || ev.venue || 'Main Arena',
          gender,
          age_category: ageCategory,
          round: ev.is_relay ? 'Relay Final' : 'Final',
          lane_number: r ? (r.lane_or_position ?? (idx + 1)) : '-',
          athlete_name: rawAthlete || (r ? `${teamName} Competitor` : 'Scheduled / Open Entry'),
          team_name: teamName,
          team_code: r?.team_code || '',
          seed_time: '-',
          official_time: mark !== '-' ? mark : (pts > 0 ? `${pts} pts` : '-'),
          place_rank: place,
          points: pts,
          status: String(ev.status || 'upcoming').toUpperCase(),
          judge_initials: ''
        });
      });
    });
    return out;
  }

  if (dataSource === 'match_fixtures') {
    if (Array.isArray(matchFixtures) && matchFixtures.length > 0) {
      return matchFixtures
        .filter(f => {
          if (filters.sportId && filters.sportId !== 'all' && String(f.sport_id) !== String(filters.sportId)) return false;
          if (!matchesStatusFilterClient(f.status, filters.status)) return false;
          if (filters.teamId && filters.teamId !== 'all') {
            if (String(f.team_a_id) !== String(filters.teamId) && String(f.team_b_id) !== String(filters.teamId)) return false;
          }
          const { gender, ageCategory } = parseCategoryMetaClient(f.round || f.notes || '');
          if (!matchesGenderFilterClient(gender, f.round, filters.gender)) return false;
          if (!matchesAgeFilterClient(ageCategory, f.round, filters.ageCategory || filters.ageGroup)) return false;
          return true;
        })
        .map(f => {
          const { gender, ageCategory } = parseCategoryMetaClient(f.round || f.notes || '');
          let winner = '-';
          if (f.status === 'completed' || f.status === 'draw') {
            if (f.winner_name) winner = f.winner_name;
            else if (f.status === 'draw') winner = 'Draw';
            else if (f.score_a > f.score_b) winner = f.team_a_name;
            else if (f.score_b > f.score_a) winner = f.team_b_name;
          }
          return {
            fixture_id: `#${f.id}`,
            sport_name: f.sport_name || f.sport || 'Sport',
            scheduled_time: f.scheduled_at ? new Date(f.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : (f.time || '-'),
            scheduled_date: f.scheduled_at ? new Date(f.scheduled_at).toLocaleDateString() : '-',
            venue_name: f.venue_name || f.venue || 'Main Arena',
            round: f.round || 'League',
            gender,
            age_group: ageCategory,
            age_category: ageCategory,
            team_a_name: f.team_a_name || 'TBD',
            team_b_name: f.team_b_name || 'TBD',
            score: (f.status === 'completed' || f.status === 'in_progress' || f.status === 'draw') ? `${f.score_a ?? 0} - ${f.score_b ?? 0}` : 'vs',
            status: String(f.status || 'upcoming').toUpperCase(),
            winner
          };
        });
    }

    // Fallback to placement events schedule if no head-to-head match fixtures exist
    return (athleticsEvents || []).map((ev, idx) => {
      const { gender, ageCategory } = parseCategoryMetaClient(ev.category);
      const first = (ev.results || []).find(r => Number(r.placement) === 1);
      const second = (ev.results || []).find(r => Number(r.placement) === 2);
      return {
        fixture_id: `#${idx + 1}`,
        sport_name: ev.sport_name || 'Swimming / Athletics',
        scheduled_time: ev.scheduled_at ? new Date(ev.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-',
        scheduled_date: ev.scheduled_at ? new Date(ev.scheduled_at).toLocaleDateString() : '-',
        venue_name: ev.venue_name || 'Main Pool / Arena',
        round: ev.category || 'Final',
        gender,
        age_group: ageCategory,
        age_category: ageCategory,
        team_a_name: ev.name || 'Event',
        team_b_name: second ? `2nd: ${second.team_name || second.team_code}` : 'All Houses',
        score: first ? `1st: ${first.team_name || first.team_code}` : 'Scheduled',
        status: String(ev.status || 'upcoming').toUpperCase(),
        winner: first ? (first.team_name || first.team_code) : '-'
      };
    });
  }

  if (dataSource === 'standings_medals') {
    const wantsGender = groupBy === 'gender' || colKeys.includes('gender') || (filters.gender && filters.gender !== 'all');
    const wantsAge = groupBy === 'age_category' || colKeys.includes('age_category') || (filters.ageCategory && filters.ageCategory !== 'all');

    if ((wantsGender || wantsAge) && Array.isArray(athleticsEvents) && athleticsEvents.length > 0) {
      const bucketMap = new Map();
      athleticsEvents.forEach(ev => {
        if (filters.sportId && filters.sportId !== 'all' && String(ev.sport_id) !== String(filters.sportId)) return;
        if (!matchesStatusFilterClient(ev.status, filters.status)) return;
        const { gender, ageCategory } = parseCategoryMetaClient(ev.category);
        if (!matchesGenderFilterClient(gender, ev.category, filters.gender)) return;
        if (!matchesAgeFilterClient(ageCategory, ev.category, filters.ageCategory)) return;

        (ev.results || []).forEach(r => {
          if (filters.teamId && filters.teamId !== 'all' && String(r.team_id) !== String(filters.teamId)) return;
          const tName = r.team_name || r.teamName || r.team_code || 'House';
          const gKey = wantsGender ? gender : 'All Genders';
          const aKey = wantsAge ? ageCategory : 'All Ages';
          const mapKey = `${r.team_id || tName}__${gKey}__${aKey}`;

          if (!bucketMap.has(mapKey)) {
            bucketMap.set(mapKey, {
              team_name: tName,
              team_code: r.team_code || '',
              sport_name: ev.sport_name || 'Tournament Aggregate',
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
          entry.eventsSet.add(ev.id);
          const place = Number(r.placement);
          if (place === 1) entry.gold_count += 1;
          else if (place === 2) entry.silver_count += 1;
          else if (place === 3) entry.bronze_count += 1;
          entry.total_points += Number(r.points) || 0;
        });
      });

      if (bucketMap.size > 0) {
        const sorted = Array.from(bucketMap.values()).sort((a, b) => {
          if (groupBy === 'gender' && a.gender !== b.gender) return a.gender.localeCompare(b.gender);
          if (groupBy === 'age_category' && a.age_category !== b.age_category) return a.age_category.localeCompare(b.age_category);
          if (b.total_points !== a.total_points) return b.total_points - a.total_points;
          if (b.gold_count !== a.gold_count) return b.gold_count - a.gold_count;
          if (b.silver_count !== a.silver_count) return b.silver_count - a.silver_count;
          return a.team_name.localeCompare(b.team_name);
        });
        const rankCounters = {};
        return sorted.map(item => {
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

    const baseList = Array.isArray(logLeaderboard) && logLeaderboard.length > 0
      ? logLeaderboard
      : (teams || []);
    return baseList.map((t, idx) => {
      const gold = Number(t.gold ?? t.gold_count ?? 0);
      const silver = Number(t.silver ?? t.silver_count ?? 0);
      const bronze = Number(t.bronze ?? t.bronze_count ?? 0);
      const totalMedals = gold + silver + bronze;
      const pts = Number(t.total_points ?? t.points ?? t.total ?? 0);
      const evEntered = Number(t.events_entered ?? t.played ?? 0);
      return {
        position_rank: idx + 1,
        team_name: t.name || t.team_name || 'House / Team',
        team_code: t.code || t.team_code || '',
        sport_name: 'Tournament Aggregate',
        gender: 'All Genders',
        age_category: 'All Ages',
        events_entered: evEntered,
        played: Number(t.played ?? evEntered),
        won: Number(t.won ?? gold),
        drawn: Number(t.drawn ?? 0),
        lost: Number(t.lost ?? 0),
        gold_count: gold,
        silver_count: silver,
        bronze_count: bronze,
        total_medals: totalMedals,
        total_points: pts
      };
    });
  }

  if (dataSource === 'rosters_athletes') {
    const includeAgeInGroup =
      colKeys.includes('age_category') ||
      groupBy === 'age_category' ||
      Boolean(filters.ageCategory && filters.ageCategory !== 'all');

    const rosterMap = new Map();
    (athleticsEvents || []).forEach(ev => {
      if (filters.sportId && filters.sportId !== 'all' && String(ev.sport_id) !== String(filters.sportId)) return;
      if (!matchesStatusFilterClient(ev.status, filters.status)) return;
      const { gender, ageCategory } = parseCategoryMetaClient(ev.category);
      if (!matchesGenderFilterClient(gender, ev.category, filters.gender)) return;
      if (!matchesAgeFilterClient(ageCategory, ev.category, filters.ageCategory)) return;

      (ev.results || []).forEach(r => {
        if (filters.teamId && filters.teamId !== 'all' && String(r.team_id) !== String(filters.teamId)) return;
        const rawName = String(r.athlete_name || r.athleteName || '').trim();
        const isNamed = rawName.length > 0;
        const tName = r.team_name || r.teamName || r.team_code || 'House';
        const ageBucket = includeAgeInGroup ? ageCategory : 'All Ages';
        const key = isNamed
          ? `named__${r.team_id || tName}__${rawName.toLowerCase()}__${gender}__${ageBucket}`
          : `squad__${r.team_id || tName}__${gender}__${ageBucket}`;

        const displayName = isNamed
          ? rawName
          : (includeAgeInGroup && ageCategory && ageCategory !== 'Open'
              ? `${tName} (${gender} ${ageCategory})`
              : `${tName} (${gender} Division)`);

        if (!rosterMap.has(key)) {
          rosterMap.set(key, {
            athlete_name: displayName,
            team_name: tName,
            team_code: r.team_code || '',
            sport_name: ev.sport_name || '',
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
        if (ev.name) entry.eventsSet.add(ev.name);
        entry.total_events += 1;

        const place = Number(r.placement);
        if (place > 0) {
          if (entry.best_place === null || place < entry.best_place) entry.best_place = place;
          if (place === 1) entry.gold_count += 1;
          else if (place === 2) entry.silver_count += 1;
          else if (place === 3) entry.bronze_count += 1;
        }
        entry.total_points += Number(r.points) || 0;
      });
    });

    if (rosterMap.size > 0) {
      const sorted = Array.from(rosterMap.values()).sort((a, b) => {
        if (groupBy === 'gender' && a.gender !== b.gender) return a.gender.localeCompare(b.gender);
        if (b.total_points !== a.total_points) return b.total_points - a.total_points;
        if (b.gold_count !== a.gold_count) return b.gold_count - a.gold_count;
        if (b.total_events !== a.total_events) return b.total_events - a.total_events;
        return a.team_name.localeCompare(b.team_name);
      });

      let bib = 101;
      let rank = 1;
      return sorted.map(item => {
        const evList = Array.from(item.eventsSet);
        const regEventsLabel = evList.length <= 4
          ? evList.join(', ')
          : `${evList.slice(0, 4).join(', ')} (+${evList.length - 4} more)`;
        const ageList = Array.from(item.ageSet);
        const totalMedals = item.gold_count + item.silver_count + item.bronze_count;
        return {
          position_rank: rank++,
          bib_number: `#${bib++}`,
          athlete_name: item.athlete_name,
          team_name: item.team_name,
          team_code: item.team_code,
          gender: item.gender,
          age_category: ageList.length === 1 ? ageList[0] : (ageList.join(', ') || 'Open'),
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

    // Fallback to teams list
    let bib = 101;
    let rank = 1;
    return (teams || []).map(t => ({
      position_rank: rank++,
      bib_number: `#${bib++}`,
      athlete_name: `${t.name} Delegation`,
      team_name: t.name,
      team_code: t.code || '',
      gender: 'OPEN',
      age_category: 'All Ages',
      registered_events: 'All Tournament Events',
      total_events: (athleticsEvents || []).length,
      best_place: '-',
      gold_count: 0,
      silver_count: 0,
      bronze_count: 0,
      total_medals: 0,
      total_points: 0
    }));
  }

  return [];
}

// Domain column definitions with defaults
export const REPORT_DOMAINS = [
  {
    id: 'placement_events',
    label: 'Heats, Galas & Placement Events',
    description: 'Lane sheets, timekeeper cards, race heats, field attempts, and individual event results.',
    defaultOrientation: 'landscape',
    availableColumns: [
      { key: 'event_number', label: 'Event #', defaultWidth: 15, align: 'center' },
      { key: 'event_name', label: 'Event / Discipline', defaultWidth: 40, align: 'left' },
      { key: 'sport_name', label: 'Sport', defaultWidth: 25, align: 'left' },
      { key: 'gender', label: 'Gender', defaultWidth: 16, align: 'center' },
      { key: 'age_category', label: 'Age Category', defaultWidth: 20, align: 'center' },
      { key: 'round', label: 'Round', defaultWidth: 18, align: 'center' },
      { key: 'lane_number', label: 'Lane / Pos', defaultWidth: 14, align: 'center' },
      { key: 'athlete_name', label: 'Athlete / Relay Squad', defaultWidth: 38, align: 'left' },
      { key: 'team_name', label: 'House / Team', defaultWidth: 28, align: 'left' },
      { key: 'seed_time', label: 'Seed Time / Mark', defaultWidth: 20, align: 'center' },
      { key: 'official_time', label: 'Official Time / Dist', defaultWidth: 25, align: 'center' },
      { key: 'place_rank', label: 'Place', defaultWidth: 15, align: 'center' },
      { key: 'points', label: 'Points', defaultWidth: 15, align: 'right' },
      { key: 'status', label: 'Status', defaultWidth: 20, align: 'center' },
      { key: 'venue_name', label: 'Venue / Pool', defaultWidth: 25, align: 'left' },
      { key: 'judge_initials', label: 'Judge Initials', defaultWidth: 20, align: 'center' }
    ],
    groupingOptions: [
      { id: 'none', label: 'No Grouping (Flat Table)' },
      { id: 'event_name', label: 'Group by Event Name' },
      { id: 'team_name', label: 'Group by House / Team' },
      { id: 'age_category', label: 'Group by Age Category' },
      { id: 'gender', label: 'Group by Gender' }
    ]
  },
  {
    id: 'match_fixtures',
    label: 'Match Fixtures & Pitch Schedules',
    description: 'Head-to-head fixtures, referee schedules, court rotations, and league match outcomes.',
    defaultOrientation: 'portrait',
    availableColumns: [
      { key: 'fixture_id', label: 'Match #', defaultWidth: 15, align: 'center' },
      { key: 'sport_name', label: 'Sport', defaultWidth: 25, align: 'left' },
      { key: 'scheduled_date', label: 'Date', defaultWidth: 22, align: 'center' },
      { key: 'scheduled_time', label: 'Time', defaultWidth: 18, align: 'center' },
      { key: 'venue_name', label: 'Pitch / Court', defaultWidth: 30, align: 'left' },
      { key: 'round', label: 'Round / Pool', defaultWidth: 20, align: 'center' },
      { key: 'gender', label: 'Gender', defaultWidth: 16, align: 'center' },
      { key: 'age_group', label: 'Age Group', defaultWidth: 20, align: 'center' },
      { key: 'team_a_name', label: 'Team A (Home)', defaultWidth: 35, align: 'left' },
      { key: 'score', label: 'Score / Result', defaultWidth: 22, align: 'center' },
      { key: 'team_b_name', label: 'Team B (Away)', defaultWidth: 35, align: 'left' },
      { key: 'status', label: 'Status', defaultWidth: 20, align: 'center' },
      { key: 'winner', label: 'Winner', defaultWidth: 30, align: 'left' }
    ],
    groupingOptions: [
      { id: 'none', label: 'No Grouping (Flat Table)' },
      { id: 'sport_name', label: 'Group by Sport' },
      { id: 'venue_name', label: 'Group by Pitch / Court' },
      { id: 'round', label: 'Group by Round' },
      { id: 'gender', label: 'Group by Gender' },
      { id: 'scheduled_date', label: 'Group by Date' }
    ]
  },
  {
    id: 'standings_medals',
    label: 'Championship Standings & Medal Tables',
    description: 'Multi-sport aggregated standings, gender & age division rankings, overall medal tallies, and points breakdown.',
    defaultOrientation: 'portrait',
    availableColumns: [
      { key: 'position_rank', label: 'Rank', defaultWidth: 14, align: 'center' },
      { key: 'team_name', label: 'House / Team', defaultWidth: 42, align: 'left' },
      { key: 'gender', label: 'Gender', defaultWidth: 18, align: 'center' },
      { key: 'age_category', label: 'Age Group', defaultWidth: 20, align: 'center' },
      { key: 'sport_name', label: 'Sport / Division', defaultWidth: 28, align: 'left' },
      { key: 'events_entered', label: 'Events', defaultWidth: 16, align: 'center' },
      { key: 'gold_count', label: 'Gold (1st)', defaultWidth: 18, align: 'center' },
      { key: 'silver_count', label: 'Silver (2nd)', defaultWidth: 18, align: 'center' },
      { key: 'bronze_count', label: 'Bronze (3rd)', defaultWidth: 18, align: 'center' },
      { key: 'total_medals', label: 'Total Medals', defaultWidth: 22, align: 'center' },
      { key: 'total_points', label: 'Total Points', defaultWidth: 22, align: 'right' },
      { key: 'played', label: 'Played (P)', defaultWidth: 16, align: 'center' },
      { key: 'won', label: 'Won (W)', defaultWidth: 16, align: 'center' },
      { key: 'drawn', label: 'Drawn (D)', defaultWidth: 16, align: 'center' },
      { key: 'lost', label: 'Lost (L)', defaultWidth: 16, align: 'center' }
    ],
    groupingOptions: [
      { id: 'none', label: 'No Grouping (Single Aggregate Table)' },
      { id: 'gender', label: 'Group by Gender Division (Boys / Girls)' },
      { id: 'age_category', label: 'Group by Age Category (U9, U10, U11...)' },
      { id: 'sport_name', label: 'Group by Sport / Discipline' },
      { id: 'team_name', label: 'Group by House / Team' }
    ]
  },
  {
    id: 'rosters_athletes',
    label: 'Athlete Rosters & Delegation Entries',
    description: 'Master list of competitors & squad entries, house registrations, gender/age breakdown, medals, and points.',
    defaultOrientation: 'portrait',
    availableColumns: [
      { key: 'bib_number', label: 'Bib / ID', defaultWidth: 16, align: 'center' },
      { key: 'position_rank', label: 'Rank', defaultWidth: 14, align: 'center' },
      { key: 'athlete_name', label: 'Athlete / Squad Name', defaultWidth: 40, align: 'left' },
      { key: 'team_name', label: 'House / Team', defaultWidth: 30, align: 'left' },
      { key: 'gender', label: 'Gender', defaultWidth: 16, align: 'center' },
      { key: 'age_category', label: 'Age Group', defaultWidth: 20, align: 'center' },
      { key: 'registered_events', label: 'Entered Disciplines', defaultWidth: 45, align: 'left' },
      { key: 'total_events', label: 'Event Count', defaultWidth: 18, align: 'center' },
      { key: 'best_place', label: 'Best Finish', defaultWidth: 18, align: 'center' },
      { key: 'gold_count', label: 'Gold (1st)', defaultWidth: 16, align: 'center' },
      { key: 'silver_count', label: 'Silver (2nd)', defaultWidth: 16, align: 'center' },
      { key: 'bronze_count', label: 'Bronze (3rd)', defaultWidth: 16, align: 'center' },
      { key: 'total_medals', label: 'Total Medals', defaultWidth: 20, align: 'center' },
      { key: 'total_points', label: 'Total Points', defaultWidth: 20, align: 'right' }
    ],
    groupingOptions: [
      { id: 'none', label: 'No Grouping (Ranked / Alphabetical)' },
      { id: 'gender', label: 'Group by Gender' },
      { id: 'age_category', label: 'Group by Age Group' },
      { id: 'team_name', label: 'Group by House / Team' }
    ]
  }
];

/**
 * Generate and download a Custom Report in PDF format
 */
export function generateCustomReportPDF(template, rows = [], metadata = {}) {
  const config = template.config || {};
  const orientation = template.orientation || config.orientation || 'portrait';
  const pageSize = template.page_size || config.pageSize || 'a4';
  const density = config.density || 'standard';
  const rawTitle = (config.title && config.title.trim().length > 1) ? config.title.trim() : '';
  const title = rawTitle || template.name || 'Custom Official Report';
  const subtitle = config.subtitle || template.description || '';
  const eventTitle = metadata.eventTitle || 'Official Tournament Grid';
  const orgName = metadata.orgName || '';
  const showSignOff = config.showSignatureBlock ?? false;
  const signatureLabel = config.signatureLabel || 'Authorized Official Signature & Stamp';

  const doc = createPdf(orientation, pageSize);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const availTableWidth = pageWidth - 24;

  // Typography & Density sizing
  const fontSizeMap = {
    compact: { body: 7.5, head: 8, padding: 1.8 },
    standard: { body: 8.5, head: 9, padding: 2.6 },
    spacious: { body: 9.5, head: 10, padding: 3.5 }
  };
  const sizes = fontSizeMap[density] || fontSizeMap.standard;

  // Selected Columns
  const activeCols = (config.columns && config.columns.length > 0)
    ? config.columns
    : [{ key: 'event_name', label: 'Event' }, { key: 'team_name', label: 'Team' }];

  const tableHeaders = activeCols.map(c => c.label || c.key);

  // Proportionally scale column widths if total requested width exceeds printable width
  const totalReqWidth = activeCols.reduce((sum, c) => sum + (Number(c.width) || 22), 0);
  const widthScale = totalReqWidth > availTableWidth ? (availTableWidth / totalReqWidth) : 1;

  const columnStyles = {};
  activeCols.forEach((c, idx) => {
    columnStyles[idx] = {
      halign: c.align || 'left',
      cellWidth: c.width ? Math.max(10, Math.floor(Number(c.width) * widthScale)) : 'auto'
    };
  });

  // Header drawing function for each page
  const drawHeader = () => {
    doc.setFillColor(15, 23, 42); // slate-900
    doc.rect(0, 0, pageWidth, 20, 'F');

    doc.setFillColor(59, 130, 246); // blue-500
    doc.rect(0, 20, pageWidth, 1.5, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(eventTitle.toUpperCase(), 14, 9);

    if (orgName) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184);
      doc.text(orgName, 14, 15);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(248, 250, 252);
    doc.text(title, pageWidth - 14, 9, { align: 'right' });

    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text(subtitle, pageWidth - 14, 15, { align: 'right' });
    }
  };

  // Grouping logic
  const groupBy = config.groupBy || 'none';
  const showSubtotals = config.showSubtotals ?? true;
  const tableData = [];

  if (groupBy && groupBy !== 'none' && rows.length > 0) {
    const groups = {};
    rows.forEach(r => {
      const gVal = r[groupBy] || 'General';
      if (!groups[gVal]) groups[gVal] = [];
      groups[gVal].push(r);
    });

    Object.entries(groups).forEach(([groupName, groupRows]) => {
      const countSuffix = showSubtotals
        ? ` (${groupRows.length} ${groupRows.length === 1 ? 'Entry' : 'Entries'})`
        : '';
      const bannerRow = [
        {
          content: `${String(groupName).toUpperCase()}${countSuffix}`,
          colSpan: activeCols.length,
          styles: {
            fillColor: [226, 232, 240],
            textColor: [15, 23, 42],
            fontStyle: 'bold',
            halign: 'left',
            fontSize: sizes.body + 0.5
          }
        }
      ];
      tableData.push(bannerRow);

      groupRows.forEach(row => {
        tableData.push(activeCols.map(c => row[c.key] != null ? String(row[c.key]) : '-'));
      });
    });
  } else {
    rows.forEach(row => {
      tableData.push(activeCols.map(c => row[c.key] != null ? String(row[c.key]) : '-'));
    });
  }

  runAutoTable(doc, {
    head: [tableHeaders],
    body: tableData,
    startY: 26,
    margin: { top: 26, right: 12, bottom: showSignOff ? 36 : 18, left: 12 },
    styles: {
      fontSize: sizes.body,
      cellPadding: sizes.padding,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.1
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontSize: sizes.head,
      fontStyle: 'bold',
      halign: 'center'
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    columnStyles,
    didDrawPage: (data) => {
      drawHeader(data);

      const totalPages = doc.internal.getNumberOfPages();
      const currentPage = data.pageNumber;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text(
        `Generated: ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString()} | Page ${currentPage} of ${totalPages}`,
        14,
        pageHeight - 8
      );
      doc.text(
        `FixtureGrid Official Tournament Protocol`,
        pageWidth - 14,
        pageHeight - 8,
        { align: 'right' }
      );
    }
  });

  if (showSignOff) {
    const finalY = doc.lastAutoTable ? doc.lastAutoTable.finalY + 8 : pageHeight - 30;

    let sigY = finalY;
    if (sigY + 22 > pageHeight - 12) {
      doc.addPage();
      drawHeader();
      sigY = 32;
    }

    doc.setDrawColor(148, 163, 184);
    doc.setLineDashPattern([1, 1], 0);

    doc.line(14, sigY + 12, 90, sigY + 12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(signatureLabel, 14, sigY + 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('Date: ________________________', 14, sigY + 20);

    doc.line(pageWidth - 90, sigY + 12, pageWidth - 14, sigY + 12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('Chief Recording Judge / Scrutineer', pageWidth - 90, sigY + 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('Date: ________________________', pageWidth - 90, sigY + 20);

    doc.setLineDashPattern([], 0);
  }

  const safeFilename = `${title.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now()}`;
  doc.save(`${safeFilename}.pdf`);
}

/**
 * Generate and download a Custom Report in CSV format
 */
export function generateCustomReportCSV(template, rows = []) {
  const config = template.config || {};
  const rawTitle = (config.title && config.title.trim().length > 1) ? config.title.trim() : '';
  const title = rawTitle || template.name || 'custom_report';
  const activeCols = (config.columns && config.columns.length > 0)
    ? config.columns
    : [{ key: 'event_name', label: 'Event' }, { key: 'team_name', label: 'Team' }];

  const headers = activeCols.map(c => c.label || c.key);
  const csvRows = rows.map(r => activeCols.map(c => r[c.key] != null ? String(r[c.key]) : ''));

  const safeFilename = `${title.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now()}`;
  downloadCSV(safeFilename, headers, csvRows);
}
