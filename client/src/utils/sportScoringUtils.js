/**
 * Shared Sport Scoring Utilities (Tennis Sets & Games, Cricket Runs/Wickets/Overs/NRR, Rugby Bonus, Standard)
 * Used across LiveScores, Mobile Scorekeeper, Fixtures, Standings, Public Watch, TV Mode, and PDF/CSV Reports.
 */

const SETS_GAMES_KEYWORDS = [
  'tennis', 'table tennis', 'ping pong', 'badminton', 'squash', 'padel', 'pickleball', 'volleyball', 'beach volleyball'
];

const CRICKET_KEYWORDS = [
  'cricket', 't10', 't20', 'super 8', '6-a-side', 'sixes', 'indoor cricket', 'odi'
];

const BONUS_KEYWORDS = ['rugby'];

const PLACEMENT_KEYWORDS = [
  'athletics', 'swimming', 'aquatics', 'cross country', 'gala', 'diving', 'track', 'field', 'gymnastics', 'triathlon'
];

export const SPORT_DISCIPLINE_PRESETS = [
  {
    key: 'tennis',
    label: '🎾 Tennis',
    name: 'Tennis',
    scoring_type: 'points',
    scoring_system: 'sets_games',
    win_points: 2,
    draw_points: 0,
    scoring_rules: {
      win_points: 2,
      draw_points: 0,
      loss_points: 0,
      max_sets: 3,
      sets_to_win: 2,
      games_per_set: 6,
      tiebreak_enabled: true,
      match_tiebreak_points: 10
    }
  },
  {
    key: 'cricket_t20',
    label: '🏏 Cricket (T20)',
    name: 'Cricket',
    scoring_type: 'points',
    scoring_system: 'cricket_runs',
    win_points: 2,
    draw_points: 1,
    scoring_rules: {
      win_points: 2,
      tie_points: 1,
      draw_points: 1,
      no_result_points: 1,
      loss_points: 0,
      default_overs: 20,
      max_wickets: 10,
      calculate_nrr: true
    }
  },
  {
    key: 'cricket_t10',
    label: '🏏 Cricket (T10)',
    name: 'T10 Cricket',
    scoring_type: 'points',
    scoring_system: 'cricket_runs',
    win_points: 2,
    draw_points: 1,
    scoring_rules: {
      win_points: 2,
      tie_points: 1,
      draw_points: 1,
      no_result_points: 1,
      loss_points: 0,
      default_overs: 10,
      max_wickets: 10,
      calculate_nrr: true
    }
  },
  {
    key: 'soccer',
    label: '⚽ Soccer',
    name: 'Soccer',
    scoring_type: 'points',
    scoring_system: 'standard_points',
    win_points: 3,
    draw_points: 1,
    scoring_rules: { win_points: 3, draw_points: 1, loss_points: 0 }
  },
  {
    key: 'rugby',
    label: '🏉 Rugby',
    name: 'Rugby',
    scoring_type: 'points',
    scoring_system: 'bonus_points',
    win_points: 4,
    draw_points: 2,
    scoring_rules: { win_points: 4, draw_points: 2, loss_points: 0, try_bonus_threshold: 4, losing_bonus_margin: 7 }
  },
  {
    key: 'netball',
    label: '🏐 Netball',
    name: 'Netball',
    scoring_type: 'points',
    scoring_system: 'standard_points',
    win_points: 2,
    draw_points: 1,
    scoring_rules: { win_points: 2, draw_points: 1, loss_points: 0 }
  },
  {
    key: 'swimming',
    label: '🏊 Swimming',
    name: 'Swimming',
    scoring_type: 'placement',
    scoring_system: 'placement',
    win_points: 0,
    draw_points: 0,
    scoring_rules: {}
  },
  {
    key: 'athletics',
    label: '🏃 Athletics',
    name: 'Athletics',
    scoring_type: 'placement',
    scoring_system: 'placement',
    win_points: 0,
    draw_points: 0,
    scoring_rules: {}
  }
];

export function detectSportScoringSystem(sportName = '', existingSport = null) {
  const explicitSystem = String(existingSport?.scoring_system || '').toLowerCase().trim();
  const explicitType = String(existingSport?.scoring_type || '').toLowerCase().trim();

  if (explicitType === 'placement' || explicitSystem === 'placement') return 'placement';
  if (explicitSystem && explicitSystem !== 'standard_points') return explicitSystem;

  const lower = String(sportName || existingSport?.name || '').toLowerCase().trim();
  if (!lower) return explicitSystem || 'standard_points';

  if (PLACEMENT_KEYWORDS.some((kw) => lower.includes(kw))) return 'placement';
  if (SETS_GAMES_KEYWORDS.some((kw) => lower.includes(kw))) return 'sets_games';
  if (CRICKET_KEYWORDS.some((kw) => lower === kw || lower.includes(kw))) return 'cricket_runs';
  if (BONUS_KEYWORDS.some((kw) => lower.includes(kw))) return 'bonus_points';

  return explicitSystem || 'standard_points';
}

export function getDefaultSportRules(scoringSystem, sportName = '') {
  const lower = String(sportName || '').toLowerCase().trim();

  if (scoringSystem === 'sets_games') {
    let gamesPerSet = 6;
    if (lower.includes('table tennis') || lower.includes('ping pong') || lower.includes('squash') || lower.includes('pickleball')) {
      gamesPerSet = 11;
    } else if (lower.includes('badminton')) {
      gamesPerSet = 21;
    } else if (lower.includes('volleyball')) {
      gamesPerSet = 25;
    }
    return {
      win_points: 2,
      draw_points: 0,
      loss_points: 0,
      max_sets: 3,
      sets_to_win: 2,
      games_per_set: gamesPerSet,
      tiebreak_enabled: true,
      match_tiebreak_points: 10
    };
  }

  if (scoringSystem === 'cricket_runs') {
    let defaultOvers = 20;
    let maxWickets = 10;
    if (lower.includes('t10')) defaultOvers = 10;
    else if (lower.includes('6-a-side') || lower.includes('sixes')) {
      defaultOvers = 6;
      maxWickets = 5;
    } else if (lower.includes('super 8') || lower.includes('indoor')) {
      defaultOvers = 8;
      maxWickets = 7;
    } else if (lower === 'odi' || lower.includes('odi ') || lower.includes('50 over')) {
      defaultOvers = 50;
    } else if (lower.includes('15 over')) {
      defaultOvers = 15;
    }
    return {
      win_points: 2,
      tie_points: 1,
      draw_points: 1,
      no_result_points: 1,
      loss_points: 0,
      default_overs: defaultOvers,
      max_wickets: maxWickets,
      calculate_nrr: true
    };
  }

  if (scoringSystem === 'bonus_points') {
    return {
      win_points: 4,
      draw_points: 2,
      loss_points: 0,
      try_bonus_threshold: 4,
      losing_bonus_margin: 7
    };
  }

  if (scoringSystem === 'placement') {
    return {};
  }

  return {
    win_points: 3,
    draw_points: 1,
    loss_points: 0
  };
}

export function detectFixtureScoringSystem(fixture, sportObj = null) {
  if (!fixture && !sportObj) return 'standard_points';
  if (
    fixture?.scoring_type === 'placement' ||
    fixture?.scoring_system === 'placement' ||
    Array.isArray(fixture?.podium_results) ||
    Array.isArray(fixture?.results) ||
    fixture?.is_relay !== undefined ||
    (fixture?.event_name && !fixture?.team_a_id && !fixture?.team_b_id && !fixture?.team_a_code && !fixture?.team_b_code)
  ) {
    return 'placement';
  }
  const detailsSystem = fixture?.score_details?.system;
  if (detailsSystem === 'sets_games' || detailsSystem === 'cricket_runs' || detailsSystem === 'bonus_points') {
    return detailsSystem;
  }
  if (Array.isArray(fixture?.score_details?.sets)) return 'sets_games';
  if (fixture?.score_details?.runs_a !== undefined || fixture?.score_details?.overs_a !== undefined) return 'cricket_runs';

  return detectSportScoringSystem(
    fixture?.sport_name || fixture?.sport || sportObj?.name || '',
    {
      scoring_system: fixture?.scoring_system || sportObj?.scoring_system,
      scoring_type: fixture?.scoring_type || sportObj?.scoring_type
    }
  );
}

export function getFixtureScoringRules(fixture, sportObj = null) {
  const system = detectFixtureScoringSystem(fixture, sportObj);
  const defaults = getDefaultSportRules(system, fixture?.sport_name || sportObj?.name || '');
  return {
    ...defaults,
    ...(sportObj?.scoring_rules || {}),
    ...(fixture?.scoring_rules || {})
  };
}

// ============================================================================
// TENNIS / SETS & GAMES HELPERS
// ============================================================================

export function isSetCompleteClient(gA, gB, rules = {}, isFinal = false, resultType = 'normal') {
  const a = Number(gA) || 0;
  const b = Number(gB) || 0;
  if (a === 0 && b === 0) return null;
  if (a === b) return null;

  const target = Number(rules.games_per_set) || 6;
  const maxG = Math.max(a, b);
  const diff = Math.abs(a - b);

  if (maxG >= target && (diff >= 2 || maxG >= target + 1)) {
    return a > b ? 'A' : 'B';
  }
  if (isFinal && (!resultType || resultType === 'normal')) {
    return a > b ? 'A' : 'B';
  }
  return null;
}

export function createInitialTennisDetails(fixture, rules = {}) {
  const resolvedRules = { ...getDefaultSportRules('sets_games', fixture?.sport_name), ...rules };
  const maxSets = Math.max(1, Math.min(5, Number(resolvedRules.max_sets) || 3));
  const existing = fixture?.score_details && typeof fixture.score_details === 'object' ? fixture.score_details : {};

  const sets = [];
  const tiebreaks = [];
  const rawSets = Array.isArray(existing.sets) ? existing.sets : [];
  const rawTbs = Array.isArray(existing.tiebreaks) ? existing.tiebreaks : [];

  const totalSlots = Math.max(maxSets, rawSets.length);
  for (let i = 0; i < totalSlots; i++) {
    const pair = rawSets[i];
    sets.push([
      pair ? Math.max(0, parseInt(pair[0], 10) || 0) : 0,
      pair ? Math.max(0, parseInt(pair[1], 10) || 0) : 0
    ]);
    const tb = rawTbs[i];
    tiebreaks.push(
      tb && (tb[0] != null || tb[1] != null)
        ? [tb[0] ?? '', tb[1] ?? '']
        : ['', '']
    );
  }

  return {
    system: 'sets_games',
    sets,
    tiebreaks,
    current_game: existing.current_game && typeof existing.current_game === 'object'
      ? { a: String(existing.current_game.a ?? '0'), b: String(existing.current_game.b ?? '0') }
      : { a: '0', b: '0' },
    serving: existing.serving || 'A',
    result_type: existing.result_type || 'normal'
  };
}

export function computeTennisTotals(details, rules = {}, isFinal = false) {
  const rawSets = Array.isArray(details?.sets) ? details.sets : [];
  const rawTbs = Array.isArray(details?.tiebreaks) ? details.tiebreaks : [];
  const resultType = details?.result_type || 'normal';

  let setsA = 0;
  let setsB = 0;
  let gamesA = 0;
  let gamesB = 0;
  const setStrings = [];
  let activeSetIndex = 0;
  let foundIncomplete = false;

  rawSets.forEach((pair, idx) => {
    const gA = Math.max(0, parseInt(pair?.[0], 10) || 0);
    const gB = Math.max(0, parseInt(pair?.[1], 10) || 0);
    const winner = isSetCompleteClient(gA, gB, rules, isFinal, resultType);

    if (gA > 0 || gB > 0) {
      gamesA += gA;
      gamesB += gB;
      if (winner === 'A') setsA += 1;
      else if (winner === 'B') setsB += 1;

      const tb = rawTbs[idx];
      const tbA = tb?.[0] !== '' && tb?.[0] != null ? parseInt(tb[0], 10) : null;
      const tbB = tb?.[1] !== '' && tb?.[1] != null ? parseInt(tb[1], 10) : null;
      if ((tbA != null || tbB != null) && Math.abs(gA - gB) === 1) {
        const loserPts = gA > gB ? (tbB ?? 0) : (tbA ?? 0);
        setStrings.push(`${gA}-${gB}(${loserPts})`);
      } else {
        setStrings.push(`${gA}-${gB}`);
      }
    }

    if (!winner && !foundIncomplete) {
      activeSetIndex = idx;
      foundIncomplete = true;
    }
  });

  if (!foundIncomplete) {
    activeSetIndex = Math.max(0, rawSets.length - 1);
  }

  let summary = setStrings.join(', ');
  if (resultType === 'walkover_a' || resultType === 'walkover_b') {
    summary = summary ? `${summary} (W/O)` : 'Walkover';
  } else if (resultType === 'retired_a' || resultType === 'retired_b') {
    summary = summary ? `${summary} (Ret.)` : 'Retired';
  }

  return {
    setsA,
    setsB,
    gamesA,
    gamesB,
    setStrings,
    summary,
    activeSetIndex
  };
}

/**
 * Advances live court-side tennis game point (0 -> 15 -> 30 -> 40 -> AD -> Game).
 */
export function advanceTennisPoint(details, side = 'A', rules = {}) {
  const next = {
    ...details,
    sets: (details.sets || []).map((s) => [...s]),
    tiebreaks: (details.tiebreaks || []).map((t) => (Array.isArray(t) ? [...t] : ['', ''])),
    current_game: { ...(details.current_game || { a: '0', b: '0' }) }
  };

  const { activeSetIndex } = computeTennisTotals(next, rules, false);
  if (!next.sets[activeSetIndex]) {
    next.sets[activeSetIndex] = [0, 0];
  }

  const pA = String(next.current_game.a || '0');
  const pB = String(next.current_game.b || '0');
  const winGame = (winner) => {
    if (winner === 'A') next.sets[activeSetIndex][0] = (Number(next.sets[activeSetIndex][0]) || 0) + 1;
    else next.sets[activeSetIndex][1] = (Number(next.sets[activeSetIndex][1]) || 0) + 1;
    next.current_game = { a: '0', b: '0' };
    next.serving = next.serving === 'A' ? 'B' : 'A';
  };

  const stepMap = { '0': '15', '15': '30', '30': '40' };

  if (side === 'A') {
    if (pA === 'AD') {
      winGame('A');
    } else if (pA === '40' && pB === 'AD') {
      next.current_game.b = '40';
    } else if (pA === '40' && pB === '40') {
      next.current_game.a = 'AD';
    } else if (pA === '40') {
      winGame('A');
    } else {
      next.current_game.a = stepMap[pA] || '15';
    }
  } else {
    if (pB === 'AD') {
      winGame('B');
    } else if (pB === '40' && pA === 'AD') {
      next.current_game.a = '40';
    } else if (pB === '40' && pA === '40') {
      next.current_game.b = 'AD';
    } else if (pB === '40') {
      winGame('B');
    } else {
      next.current_game.b = stepMap[pB] || '15';
    }
  }

  return next;
}

// ============================================================================
// CRICKET (RUNS, WICKETS, OVERS & NRR) HELPERS
// ============================================================================

export function parseOversValue(val) {
  if (val === null || val === undefined || val === '') {
    return { overs: 0, balls: 0, display: '0.0', decimal: 0 };
  }
  const str = String(val).trim();
  let whole = 0;
  let balls = 0;
  if (str.includes('.')) {
    const [o, b] = str.split('.');
    whole = Math.max(0, parseInt(o, 10) || 0);
    balls = Math.max(0, parseInt(String(b || '0')[0], 10) || 0);
  } else {
    whole = Math.max(0, parseInt(str, 10) || 0);
  }
  if (balls >= 6) {
    whole += Math.floor(balls / 6);
    balls = balls % 6;
  }
  return {
    overs: whole,
    balls,
    display: `${whole}.${balls}`,
    decimal: whole + balls / 6
  };
}

export function formatOversParts(overs, balls) {
  let w = Math.max(0, parseInt(overs, 10) || 0);
  let b = Math.max(0, parseInt(balls, 10) || 0);
  if (b >= 6) {
    w += Math.floor(b / 6);
    b = b % 6;
  }
  return `${w}.${b}`;
}

export function createInitialCricketDetails(fixture, rules = {}) {
  const resolvedRules = { ...getDefaultSportRules('cricket_runs', fixture?.sport_name), ...rules };
  const maxOvers = Math.max(1, Number(resolvedRules.default_overs) || 20);
  const maxWickets = Math.max(1, Number(resolvedRules.max_wickets) || 10);
  const existing = fixture?.score_details && typeof fixture.score_details === 'object' ? fixture.score_details : {};
  const isCompleted = fixture?.status === 'completed' || fixture?.status === 'draw';

  const runsA = existing.runs_a !== undefined ? Number(existing.runs_a) || 0 : (Number(fixture?.score_a) || 0);
  const runsB = existing.runs_b !== undefined ? Number(existing.runs_b) || 0 : (Number(fixture?.score_b) || 0);
  const wicketsA = Math.min(maxWickets, Math.max(0, Number(existing.wickets_a) || 0));
  const wicketsB = Math.min(maxWickets, Math.max(0, Number(existing.wickets_b) || 0));

  const ovA = existing.overs_a !== undefined
    ? parseOversValue(existing.overs_a).display
    : (isCompleted && runsA > 0 ? `${maxOvers}.0` : '0.0');
  const ovB = existing.overs_b !== undefined
    ? parseOversValue(existing.overs_b).display
    : (isCompleted && runsB > 0 ? `${maxOvers}.0` : '0.0');

  return {
    system: 'cricket_runs',
    runs_a: runsA,
    wickets_a: wicketsA,
    overs_a: ovA,
    all_out_a: Boolean(existing.all_out_a) || wicketsA >= maxWickets,
    extras_a: Math.max(0, Number(existing.extras_a) || 0),
    runs_b: runsB,
    wickets_b: wicketsB,
    overs_b: ovB,
    all_out_b: Boolean(existing.all_out_b) || wicketsB >= maxWickets,
    extras_b: Math.max(0, Number(existing.extras_b) || 0),
    max_overs: Number(existing.max_overs) || maxOvers,
    max_wickets: Number(existing.max_wickets) || maxWickets,
    batting_first: existing.batting_first || 'A',
    current_innings: Number(existing.current_innings) || 1,
    result_type: existing.result_type || 'normal'
  };
}

/**
 * Applies a 1-tap cricket delivery ('0','1','2','3','4','6','W','WD','NB') to the specified batting side ('A' or 'B').
 */
export function applyCricketDelivery(details, side = 'A', delivery = '0') {
  const next = { ...details };
  const maxOvers = Math.max(1, Number(next.max_overs) || 20);
  const maxWickets = Math.max(1, Number(next.max_wickets) || 10);

  const rKey = side === 'A' ? 'runs_a' : 'runs_b';
  const wKey = side === 'A' ? 'wickets_a' : 'wickets_b';
  const oKey = side === 'A' ? 'overs_a' : 'overs_b';
  const aoKey = side === 'A' ? 'all_out_a' : 'all_out_b';
  const exKey = side === 'A' ? 'extras_a' : 'extras_b';

  const parsedOv = parseOversValue(next[oKey]);
  let totalBalls = parsedOv.overs * 6 + parsedOv.balls;
  const maxBalls = maxOvers * 6;

  // Do not advance legal balls if innings is already all out or quota completed
  const inningsClosed = next[aoKey] || (next[wKey] >= maxWickets) || (totalBalls >= maxBalls);

  if (delivery === 'WD' || delivery === 'NB') {
    next[rKey] = (Number(next[rKey]) || 0) + 1;
    next[exKey] = (Number(next[exKey]) || 0) + 1;
    return next;
  }

  if (inningsClosed) return next;

  if (delivery === 'W') {
    const newWickets = Math.min(maxWickets, (Number(next[wKey]) || 0) + 1);
    next[wKey] = newWickets;
    if (newWickets >= maxWickets) {
      next[aoKey] = true;
    }
  } else {
    const addRuns = parseInt(delivery, 10) || 0;
    next[rKey] = (Number(next[rKey]) || 0) + addRuns;
  }

  totalBalls = Math.min(maxBalls, totalBalls + 1);
  next[oKey] = formatOversParts(Math.floor(totalBalls / 6), totalBalls % 6);

  return next;
}

export function computeCricketChaseSummary(details, teamAName = 'Team A', teamBName = 'Team B', status = 'live') {
  if (!details) return '';
  const resultType = details.result_type || 'normal';
  if (resultType === 'no_result' || resultType === 'abandoned') return 'Match Abandoned / No Result';
  if (resultType === 'walkover_a') return `${teamAName} won by Walkover`;
  if (resultType === 'walkover_b') return `${teamBName} won by Walkover`;

  const runsA = Number(details.runs_a) || 0;
  const runsB = Number(details.runs_b) || 0;
  const wktsA = Number(details.wickets_a) || 0;
  const wktsB = Number(details.wickets_b) || 0;
  const maxOvers = Number(details.max_overs) || 20;
  const maxWickets = Number(details.max_wickets) || 10;
  const batFirst = details.batting_first || 'A';

  const firstRuns = batFirst === 'A' ? runsA : runsB;
  const secondRuns = batFirst === 'A' ? runsB : runsA;
  const secondWkts = batFirst === 'A' ? wktsB : wktsA;
  const secondOv = parseOversValue(batFirst === 'A' ? details.overs_b : details.overs_a);
  const firstName = batFirst === 'A' ? teamAName : teamBName;
  const secondName = batFirst === 'A' ? teamBName : teamAName;

  if (status === 'completed' || status === 'draw') {
    if (resultType === 'super_over_a') return `Match Tied • ${teamAName} won Super Over`;
    if (resultType === 'super_over_b') return `Match Tied • ${teamBName} won Super Over`;
    if (runsA === runsB) return 'Match Tied';

    if (firstRuns > secondRuns) {
      const diff = firstRuns - secondRuns;
      return `${firstName} won by ${diff} run${diff === 1 ? '' : 's'}`;
    }
    const wktsLeft = Math.max(1, maxWickets - secondWkts);
    return `${secondName} won by ${wktsLeft} wicket${wktsLeft === 1 ? '' : 's'}`;
  }

  // Live match chase calculator (2nd innings)
  const secondStarted = secondRuns > 0 || secondWkts > 0 || secondOv.overs > 0 || secondOv.balls > 0 || Number(details.current_innings) === 2;
  if (secondStarted && firstRuns > 0) {
    const target = firstRuns + 1;
    const needed = target - secondRuns;
    const ballsBowled = secondOv.overs * 6 + secondOv.balls;
    const ballsLeft = Math.max(0, maxOvers * 6 - ballsBowled);
    if (needed <= 0) {
      const wktsLeft = Math.max(1, maxWickets - secondWkts);
      return `${secondName} reached target (${wktsLeft} wkt${wktsLeft === 1 ? '' : 's'} in hand)`;
    }
    const rrr = ballsLeft > 0 ? ((needed / ballsLeft) * 6).toFixed(2) : '—';
    return `Target ${target} • ${secondName} need ${needed} off ${ballsLeft}b (RRR ${rrr})`;
  }

  const firstOv = parseOversValue(batFirst === 'A' ? details.overs_a : details.overs_b);
  if (firstOv.decimal > 0) {
    const crr = (firstRuns / firstOv.decimal).toFixed(2);
    return `1st Innings • CRR ${crr}`;
  }

  return '';
}

// ============================================================================
// UNIVERSAL DISPLAY FORMATTERS FOR CARDS, TABLES, TV MODE & PDF/CSV EXPORTS
// ============================================================================

export function hasRecordedMatchScore(fixture) {
  if (!fixture) return false;
  if (['live', 'in_progress', 'completed', 'draw'].includes(fixture.status)) {
    return fixture.score_a != null || fixture.score_b != null || fixture.score_details != null;
  }
  return false;
}

export function formatTeamSideScore(fixture, side = 'A', sportObj = null) {
  if (!fixture) return { primary: '0', secondary: null };
  const system = detectFixtureScoringSystem(fixture, sportObj);
  const details = fixture.score_details && typeof fixture.score_details === 'object' ? fixture.score_details : null;

  if (system === 'cricket_runs') {
    const runs = side === 'A'
      ? (details?.runs_a ?? fixture.score_a ?? 0)
      : (details?.runs_b ?? fixture.score_b ?? 0);
    const wkts = side === 'A' ? (details?.wickets_a ?? null) : (details?.wickets_b ?? null);
    const ov = side === 'A' ? details?.overs_a : details?.overs_b;
    const primary = wkts !== null && wkts !== undefined ? `${runs}/${wkts}` : `${runs}`;
    const secondary = ov !== undefined && ov !== null && ov !== '' ? `${parseOversValue(ov).display} ov` : null;
    return { primary, secondary };
  }

  if (system === 'sets_games') {
    const setsWon = side === 'A'
      ? (details?.sets_a ?? fixture.score_a ?? 0)
      : (details?.sets_b ?? fixture.score_b ?? 0);
    let setGames = null;
    if (Array.isArray(details?.sets) && details.sets.length > 0) {
      const idx = side === 'A' ? 0 : 1;
      const nonZero = details.sets.filter(([gA, gB]) => (Number(gA) || 0) > 0 || (Number(gB) || 0) > 0);
      if (nonZero.length > 0) {
        setGames = nonZero.map((s) => s[idx]).join(' · ');
      }
    }
    return { primary: `${setsWon}`, secondary: setGames };
  }

  const raw = side === 'A' ? (fixture.score_a ?? 0) : (fixture.score_b ?? 0);
  return { primary: `${raw}`, secondary: null };
}

export function formatMatchScoreInline(fixture, sportObj = null) {
  if (!fixture) return 'vs';
  if (!hasRecordedMatchScore(fixture)) return 'vs';

  const system = detectFixtureScoringSystem(fixture, sportObj);
  const details = fixture.score_details && typeof fixture.score_details === 'object' ? fixture.score_details : null;

  if (system === 'sets_games') {
    const setsA = details?.sets_a ?? fixture.score_a ?? 0;
    const setsB = details?.sets_b ?? fixture.score_b ?? 0;
    if (details?.summary) {
      return `${setsA} - ${setsB} (${details.summary})`;
    }
    if (Array.isArray(details?.sets) && details.sets.length > 0) {
      const rules = getFixtureScoringRules(fixture, sportObj);
      const { summary } = computeTennisTotals(details, rules, fixture.status === 'completed' || fixture.status === 'draw');
      if (summary) return `${setsA} - ${setsB} (${summary})`;
    }
    return `${setsA} - ${setsB}`;
  }

  if (system === 'cricket_runs') {
    if (details?.result_type === 'no_result' || details?.result_type === 'abandoned') {
      const rA = Number(details?.runs_a) || 0;
      const rB = Number(details?.runs_b) || 0;
      if (rA === 0 && rB === 0) return 'No Result';
    }
    if (details && (details.wickets_a !== undefined || details.overs_a !== undefined)) {
      const sideA = formatTeamSideScore(fixture, 'A', sportObj);
      const sideB = formatTeamSideScore(fixture, 'B', sportObj);
      const aStr = sideA.secondary ? `${sideA.primary} (${sideA.secondary})` : sideA.primary;
      const bStr = sideB.secondary ? `${sideB.primary} (${sideB.secondary})` : sideB.primary;
      const soSuffix = details.result_type === 'super_over_a' || details.result_type === 'super_over_b' ? ' [SO]' : '';
      return `${aStr} - ${bStr}${soSuffix}`;
    }
    return `${fixture.score_a ?? 0} - ${fixture.score_b ?? 0}`;
  }

  return `${fixture.score_a ?? 0} - ${fixture.score_b ?? 0}`;
}

export function formatMatchScoreSubline(fixture, sportObj = null) {
  if (!fixture || !hasRecordedMatchScore(fixture)) return null;
  const system = detectFixtureScoringSystem(fixture, sportObj);
  const details = fixture.score_details && typeof fixture.score_details === 'object' ? fixture.score_details : null;
  if (!details) return null;

  if (system === 'sets_games') {
    const rules = getFixtureScoringRules(fixture, sportObj);
    const { summary } = computeTennisTotals(details, rules, fixture.status === 'completed' || fixture.status === 'draw');
    const isLive = fixture.status === 'live' || fixture.status === 'in_progress';
    const cg = details.current_game;
    const hasLivePts = isLive && cg && (String(cg.a || '0') !== '0' || String(cg.b || '0') !== '0');
    if (summary && hasLivePts) return `Sets: ${summary} • Pt: ${cg.a}-${cg.b}`;
    if (summary) return `Sets: ${summary}`;
    if (hasLivePts) return `Game: ${cg.a}-${cg.b}`;
    return null;
  }

  if (system === 'cricket_runs') {
    const note = computeCricketChaseSummary(
      details,
      fixture.team_a_code || fixture.team_a_name || 'Team A',
      fixture.team_b_code || fixture.team_b_name || 'Team B',
      fixture.status
    );
    return note || null;
  }

  return null;
}

