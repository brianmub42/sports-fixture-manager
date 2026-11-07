/**
 * Multi-Sport Scoring Engine
 * Modular calculator & score normalizer for Standard Points, Sets & Games (Tennis),
 * Bonus Points (Rugby), Cricket (Runs, Wickets, Overs, ICC NRR), and Placement rankings.
 */

/**
 * Parses a cricket overs notation (e.g. 18.4 = 18 overs + 4 balls, or "19.6" -> 20.0)
 * into whole overs, legal balls (0..5), formatted display string, and true fractional overs for NRR math.
 */
export function parseCricketOvers(oversVal, optionalBalls = null) {
  if (optionalBalls !== null && optionalBalls !== undefined) {
    return parseCricketOvers({ overs: oversVal, balls: optionalBalls });
  }

  if (oversVal === null || oversVal === undefined || oversVal === '') {
    return { overs: 0, balls: 0, display: '0.0', numeric: 0, decimal: 0 };
  }

  let whole = 0;
  let balls = 0;

  if (typeof oversVal === 'object' && oversVal !== null) {
    whole = Math.max(0, Math.floor(Number(oversVal.overs) || 0));
    balls = Math.max(0, Math.floor(Number(oversVal.balls) || 0));
  } else {
    const str = String(oversVal).trim();
    if (str.includes('.')) {
      const [oPart, bPart] = str.split('.');
      whole = Math.max(0, parseInt(oPart, 10) || 0);
      const bDigit = String(bPart || '0').slice(0, 2);
      balls = Math.max(0, parseInt(bDigit.length === 1 ? bDigit : bDigit[0], 10) || 0);
      // Handle explicit 2-digit ball entry like ".10" if someone typed raw balls
      if (parseInt(bPart, 10) >= 6 && bPart.length === 1) {
        balls = parseInt(bPart, 10);
      }
    } else {
      whole = Math.max(0, parseInt(str, 10) || 0);
      balls = 0;
    }
  }

  if (balls >= 6) {
    whole += Math.floor(balls / 6);
    balls = balls % 6;
  }

  const display = `${whole}.${balls}`;
  const numeric = Number(display);
  const decimal = whole + (balls / 6);

  return { overs: whole, balls, display, numeric, decimal };
}

export function formatCricketOvers(oversVal, optionalBalls = null) {
  return parseCricketOvers(oversVal, optionalBalls).display;
}

/**
 * Determines whether a single Tennis/Set-sport set is completed.
 */
function isTennisSetWon(gA, gB, rules = {}, isFinal = false, resultType = 'normal') {
  if (gA === 0 && gB === 0) return null;
  if (gA === gB) return null;

  const target = Number(rules.games_per_set) || 6;
  const maxG = Math.max(gA, gB);
  const diff = Math.abs(gA - gB);

  // Standard completion threshold (e.g. 6-4, 7-5, 7-6, or 10-8 match tiebreak)
  const wonByStandardMargin = maxG >= target && (diff >= 2 || maxG >= target + 1);

  if (wonByStandardMargin) {
    return gA > gB ? 'A' : 'B';
  }

  // When a match is finalized normally (no mid-set retirement), honour short sets (e.g. Fast4 4-2) or pro sets
  if (isFinal && (!resultType || resultType === 'normal')) {
    return gA > gB ? 'A' : 'B';
  }

  return null;
}

/**
 * Normalizes and validates incoming score submissions across Standard, Tennis (sets_games),
 * Cricket (cricket_runs), and Bonus Points (bonus_points) sports.
 */
export function normalizeScoreSubmission(params = {}) {
  const scoringSystem = params.scoringSystem || params.fixture?.scoring_system || params.system || 'standard_points';
  const scoringRules = params.scoringRules || params.rules || params.fixture?.scoring_rules || {};
  const scoreA = params.scoreA !== undefined ? params.scoreA : params.score_a;
  const scoreB = params.scoreB !== undefined ? params.scoreB : params.score_b;
  const scoreDetails = params.scoreDetails !== undefined ? params.scoreDetails : params.score_details;
  const existingDetails = params.existingDetails !== undefined ? params.existingDetails : params.existing_details;
  const teamAId = params.teamAId !== undefined ? params.teamAId : params.fixture?.team_a_id;
  const teamBId = params.teamBId !== undefined ? params.teamBId : params.fixture?.team_b_id;
  const winnerIdOverride = params.winnerIdOverride !== undefined ? params.winnerIdOverride : params.winner_id;
  const isLive = params.isLive !== undefined ? params.isLive : (params.status === 'live' || params.isLiveUpdate === true);

  const detailsInput = scoreDetails && typeof scoreDetails === 'object'
    ? scoreDetails
    : (existingDetails && typeof existingDetails === 'object' && scoreDetails === undefined ? existingDetails : null);

  // 1. TENNIS / SETS & GAMES
  if (scoringSystem === 'sets_games') {
    const resultType = detailsInput?.result_type || 'normal';
    const rawSets = Array.isArray(detailsInput?.sets) ? detailsInput.sets : null;
    const rawTiebreaks = Array.isArray(detailsInput?.tiebreaks) ? detailsInput.tiebreaks : [];

    let normalizedSets = [];
    let normalizedTiebreaks = [];
    let setsA = 0;
    let setsB = 0;
    let gamesA = 0;
    let gamesB = 0;

    if (rawSets && rawSets.length > 0) {
      rawSets.forEach((entry, idx) => {
        const gA = Math.max(0, parseInt(Array.isArray(entry) ? entry[0] : entry?.a, 10) || 0);
        const gB = Math.max(0, parseInt(Array.isArray(entry) ? entry[1] : entry?.b, 10) || 0);
        const tbEntry = rawTiebreaks[idx] || (!Array.isArray(entry) && (entry?.tb_a != null || entry?.tb_b != null) ? [entry.tb_a, entry.tb_b] : null);

        if (gA > 0 || gB > 0) {
          normalizedSets.push([gA, gB]);
          if (tbEntry && (tbEntry[0] !== '' && tbEntry[0] != null || tbEntry[1] !== '' && tbEntry[1] != null)) {
            normalizedTiebreaks.push([
              Math.max(0, parseInt(tbEntry[0], 10) || 0),
              Math.max(0, parseInt(tbEntry[1], 10) || 0)
            ]);
          } else {
            normalizedTiebreaks.push(null);
          }

          gamesA += gA;
          gamesB += gB;

          const setWinner = isTennisSetWon(gA, gB, scoringRules, !isLive, resultType);
          if (setWinner === 'A') setsA += 1;
          else if (setWinner === 'B') setsB += 1;
        }
      });
    } else {
      setsA = Math.max(0, parseInt(scoreA, 10) || 0);
      setsB = Math.max(0, parseInt(scoreB, 10) || 0);
      gamesA = Math.max(0, parseInt(detailsInput?.games_a, 10) || 0);
      gamesB = Math.max(0, parseInt(detailsInput?.games_b, 10) || 0);
    }

    // Handle explicit walkover with no sets played
    if (!isLive && normalizedSets.length === 0) {
      const setsToWin = Number(scoringRules.sets_to_win) || 2;
      if (resultType === 'walkover_a' && setsA === 0 && setsB === 0) {
        setsA = setsToWin;
      } else if (resultType === 'walkover_b' && setsA === 0 && setsB === 0) {
        setsB = setsToWin;
      }
    }

    const setStrings = normalizedSets.map(([gA, gB], idx) => {
      const tb = normalizedTiebreaks[idx];
      if (tb && (tb[0] > 0 || tb[1] > 0) && Math.abs(gA - gB) === 1) {
        const loserTb = gA > gB ? tb[1] : tb[0];
        return `${gA}-${gB}(${loserTb})`;
      }
      return `${gA}-${gB}`;
    });

    let summary = setStrings.join(', ');
    if (resultType === 'walkover_a' || resultType === 'walkover_b') {
      summary = summary ? `${summary} (W/O)` : 'Walkover';
    } else if (resultType === 'retired_a' || resultType === 'retired_b') {
      summary = summary ? `${summary} (Ret.)` : 'Retired';
    }

    let status = isLive ? 'live' : 'completed';
    let winnerId = null;

    if (!isLive) {
      if (resultType === 'walkover_a' || resultType === 'retired_b') {
        winnerId = teamAId;
      } else if (resultType === 'walkover_b' || resultType === 'retired_a') {
        winnerId = teamBId;
      } else if (winnerIdOverride) {
        winnerId = Number(winnerIdOverride);
      } else if (setsA > setsB) {
        winnerId = teamAId;
      } else if (setsB > setsA) {
        winnerId = teamBId;
      } else if (gamesA > gamesB) {
        winnerId = teamAId;
      } else if (gamesB > gamesA) {
        winnerId = teamBId;
      } else {
        status = 'draw';
      }
    }

    const normalizedDetails = {
      ...(detailsInput || {}),
      system: 'sets_games',
      sets: normalizedSets,
      tiebreaks: normalizedTiebreaks,
      sets_a: setsA,
      sets_b: setsB,
      games_a: gamesA,
      games_b: gamesB,
      current_game: isLive && detailsInput?.current_game ? detailsInput.current_game : null,
      serving: isLive ? (detailsInput?.serving || null) : null,
      result_type: resultType,
      summary
    };

    return {
      score_a: setsA,
      score_b: setsB,
      score_details: normalizedDetails,
      winner_id: winnerId,
      status,
      summary
    };
  }

  // 2. CRICKET (RUNS, WICKETS, OVERS & NRR)
  if (scoringSystem === 'cricket_runs') {
    const maxOvers = Math.max(1, Number(detailsInput?.max_overs ?? scoringRules.default_overs ?? 20) || 20);
    const maxWickets = Math.max(1, Number(detailsInput?.max_wickets ?? scoringRules.max_wickets ?? 10) || 10);
    const resultType = detailsInput?.result_type || 'normal';

    const runsA = detailsInput?.runs_a !== undefined
      ? Math.max(0, parseInt(detailsInput.runs_a, 10) || 0)
      : Math.max(0, parseInt(scoreA, 10) || 0);
    const runsB = detailsInput?.runs_b !== undefined
      ? Math.max(0, parseInt(detailsInput.runs_b, 10) || 0)
      : Math.max(0, parseInt(scoreB, 10) || 0);

    const wicketsA = Math.min(maxWickets, Math.max(0, parseInt(detailsInput?.wickets_a ?? 0, 10) || 0));
    const wicketsB = Math.min(maxWickets, Math.max(0, parseInt(detailsInput?.wickets_b ?? 0, 10) || 0));

    const defaultOversWhenUnspecified = isLive || resultType === 'no_result' || resultType === 'abandoned' ? 0 : maxOvers;
    const parsedOversA = parseCricketOvers(
      detailsInput?.overs_a !== undefined && detailsInput?.overs_a !== '' ? detailsInput.overs_a : defaultOversWhenUnspecified
    );
    const parsedOversB = parseCricketOvers(
      detailsInput?.overs_b !== undefined && detailsInput?.overs_b !== '' ? detailsInput.overs_b : defaultOversWhenUnspecified
    );

    const allOutA = Boolean(detailsInput?.all_out_a) || wicketsA >= maxWickets;
    const allOutB = Boolean(detailsInput?.all_out_b) || wicketsB >= maxWickets;

    let status = isLive ? 'live' : 'completed';
    let winnerId = null;

    if (!isLive) {
      if (resultType === 'no_result' || resultType === 'abandoned') {
        winnerId = null;
        status = 'draw';
      } else if (resultType === 'super_over_a' || resultType === 'walkover_a') {
        winnerId = teamAId;
        status = 'completed';
      } else if (resultType === 'super_over_b' || resultType === 'walkover_b') {
        winnerId = teamBId;
        status = 'completed';
      } else if (winnerIdOverride) {
        winnerId = Number(winnerIdOverride);
        status = 'completed';
      } else if (runsA > runsB) {
        winnerId = teamAId;
        status = 'completed';
      } else if (runsB > runsA) {
        winnerId = teamBId;
        status = 'completed';
      } else {
        winnerId = null;
        status = 'draw';
      }
    }

    let summary = `${runsA}/${wicketsA} (${parsedOversA.display} ov) vs ${runsB}/${wicketsB} (${parsedOversB.display} ov)`;
    if (resultType === 'no_result' || resultType === 'abandoned') {
      summary = (runsA > 0 || runsB > 0) ? `${summary} — No Result` : 'No Result';
    } else if (resultType === 'super_over_a' || resultType === 'super_over_b') {
      summary = `${summary} (Super Over)`;
    } else if (resultType === 'walkover_a' || resultType === 'walkover_b') {
      summary = 'Walkover';
    }

    const normalizedDetails = {
      ...(detailsInput || {}),
      system: 'cricket_runs',
      runs_a: runsA,
      wickets_a: wicketsA,
      overs_a: parsedOversA.display,
      all_out_a: allOutA,
      extras_a: Math.max(0, parseInt(detailsInput?.extras_a ?? 0, 10) || 0),
      runs_b: runsB,
      wickets_b: wicketsB,
      overs_b: parsedOversB.display,
      all_out_b: allOutB,
      extras_b: Math.max(0, parseInt(detailsInput?.extras_b ?? 0, 10) || 0),
      max_overs: maxOvers,
      max_wickets: maxWickets,
      batting_first: detailsInput?.batting_first || 'A',
      current_innings: isLive ? (detailsInput?.current_innings || 1) : 2,
      result_type: resultType,
      super_over: detailsInput?.super_over || null,
      summary
    };

    return {
      score_a: runsA,
      score_b: runsB,
      score_details: normalizedDetails,
      winner_id: winnerId,
      status,
      summary
    };
  }

  // 3. STANDARD POINTS / RUGBY BONUS POINTS
  const finalScoreA = Math.max(0, parseInt(scoreA, 10) || 0);
  const finalScoreB = Math.max(0, parseInt(scoreB, 10) || 0);
  let status = isLive ? 'live' : 'completed';
  let winnerId = null;

  if (!isLive) {
    if (winnerIdOverride) {
      winnerId = Number(winnerIdOverride);
    } else if (finalScoreA > finalScoreB) {
      winnerId = teamAId;
    } else if (finalScoreB > finalScoreA) {
      winnerId = teamBId;
    } else {
      status = 'draw';
    }
  }

  return {
    score_a: finalScoreA,
    score_b: finalScoreB,
    score_details: detailsInput || null,
    winner_id: winnerId,
    status,
    summary: `${finalScoreA} - ${finalScoreB}`
  };
}

/**
 * Calculates standings table for a list of teams and completed fixtures according to sport scoring rules.
 * @param {object} params
 * @param {Array} params.teams - list of team objects { id, code, name, color, logo_url }
 * @param {Array} params.fixtures - list of completed fixture objects { team_a_id, team_b_id, score_a, score_b, score_details, winner_id, status }
 * @param {object} params.sport - sport object { scoring_system, scoring_rules, win_points, draw_points }
 * @returns {Array} sorted standings rows
 */
export function calculateStandings(arg1, arg2, arg3) {
  let teams = [];
  let fixtures = [];
  let sport = {};

  if (Array.isArray(arg1) && Array.isArray(arg2)) {
    // Determine which array is fixtures vs teams
    if (arg1.length > 0 && (arg1[0].team_a_id !== undefined || arg1[0].team_a_code !== undefined || arg1[0].score_a !== undefined || arg1[0].sport !== undefined)) {
      fixtures = arg1;
      teams = arg2;
    } else {
      teams = arg1;
      fixtures = arg2;
    }
    sport = arg3 || {};
  } else if (arg1 && typeof arg1 === 'object') {
    teams = Array.isArray(arg1.teams) ? arg1.teams : [];
    fixtures = Array.isArray(arg1.fixtures) ? arg1.fixtures : [];
    sport = arg1.sport || arg1;
  }

  const system = sport.scoring_system || 'standard_points';
  const rules = sport.scoring_rules || {};

  switch (system) {
    case 'sets_games':
      return calculateSetsGamesStandings({ teams, fixtures, rules, defaultWin: sport.win_points });
    case 'bonus_points':
      return calculateBonusPointsStandings({ teams, fixtures, rules, defaultWin: sport.win_points, defaultDraw: sport.draw_points });
    case 'cricket_runs':
      return calculateCricketStandings({ teams, fixtures, rules, defaultWin: sport.win_points, defaultDraw: sport.draw_points });
    case 'standard_points':
    default:
      return calculateStandardPointsStandings({ teams, fixtures, winPts: sport.win_points ?? 3, drawPts: sport.draw_points ?? 1 });
  }
}

/**
 * 1. Standard Points Standings (Soccer, Basketball, etc.)
 */
export function calculateStandardPointsStandings({ teams, fixtures, winPts = 3, drawPts = 1 }) {
  const table = {};
  teams.forEach(t => {
    table[t.id] = {
      ...t,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      pf: 0,
      pa: 0,
      diff: 0,
      points: 0
    };
  });

  fixtures.forEach(f => {
    const a = table[f.team_a_id];
    const b = table[f.team_b_id];
    if (!a || !b) return;

    a.played += 1;
    b.played += 1;
    a.pf += f.score_a || 0;
    a.pa += f.score_b || 0;
    b.pf += f.score_b || 0;
    b.pa += f.score_a || 0;

    if (f.winner_id === f.team_a_id || (!f.winner_id && f.score_a > f.score_b)) {
      a.won += 1;
      a.points += winPts;
      b.lost += 1;
    } else if (f.winner_id === f.team_b_id || (!f.winner_id && f.score_b > f.score_a)) {
      b.won += 1;
      b.points += winPts;
      a.lost += 1;
    } else {
      a.drawn += 1;
      b.drawn += 1;
      a.points += drawPts;
      b.points += drawPts;
    }
  });

  return Object.values(table).map(t => ({
    ...t,
    diff: t.pf - t.pa
  })).sort((a, b) => b.points - a.points || b.diff - a.diff || b.pf - a.pf || a.code.localeCompare(b.code));
}

/**
 * 2. Tennis (Sets & Games) Standings
 */
export function calculateSetsGamesStandings({ teams, fixtures, rules = {}, defaultWin }) {
  const winPts = rules.win_points !== undefined
    ? Number(rules.win_points)
    : (defaultWin !== undefined && defaultWin !== 3 ? Number(defaultWin) : 2);
  const lossPts = rules.loss_points !== undefined ? Number(rules.loss_points) : 0;
  const drawPts = rules.draw_points !== undefined ? Number(rules.draw_points) : 1;

  const table = {};
  teams.forEach(t => {
    table[t.id] = {
      ...t,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      sets_won: 0,
      sets_lost: 0,
      sets_diff: 0,
      games_won: 0,
      games_lost: 0,
      games_diff: 0,
      pf: 0,
      pa: 0,
      points: 0
    };
  });

  fixtures.forEach(f => {
    const a = table[f.team_a_id];
    const b = table[f.team_b_id];
    if (!a || !b) return;

    a.played += 1;
    b.played += 1;

    const details = f.score_details || {};
    const resultType = details.result_type || 'normal';
    let setsA = details.sets_a;
    let setsB = details.sets_b;
    let gamesA = Number(details.games_a) || 0;
    let gamesB = Number(details.games_b) || 0;

    if (Array.isArray(details.sets) && details.sets.length > 0) {
      let calcSetsA = 0;
      let calcSetsB = 0;
      let calcGamesA = 0;
      let calcGamesB = 0;
      details.sets.forEach(([rawGA, rawGB]) => {
        const gA = Number(rawGA) || 0;
        const gB = Number(rawGB) || 0;
        calcGamesA += gA;
        calcGamesB += gB;
        const setWinner = isTennisSetWon(gA, gB, rules, true, resultType);
        if (setWinner === 'A') calcSetsA++;
        else if (setWinner === 'B') calcSetsB++;
      });
      if (setsA === undefined) setsA = calcSetsA;
      if (setsB === undefined) setsB = calcSetsB;
      gamesA = calcGamesA;
      gamesB = calcGamesB;
    }

    if (setsA === undefined || setsB === undefined) {
      setsA = Number(f.score_a) || 0;
      setsB = Number(f.score_b) || 0;
    }

    a.sets_won += setsA;
    a.sets_lost += setsB;
    b.sets_won += setsB;
    b.sets_lost += setsA;

    a.games_won += gamesA;
    a.games_lost += gamesB;
    b.games_won += gamesB;
    b.games_lost += gamesA;

    if (f.winner_id === f.team_a_id || (!f.winner_id && setsA > setsB)) {
      a.won += 1;
      a.points += winPts;
      b.lost += 1;
      b.points += lossPts;
    } else if (f.winner_id === f.team_b_id || (!f.winner_id && setsB > setsA)) {
      b.won += 1;
      b.points += winPts;
      a.lost += 1;
      a.points += lossPts;
    } else {
      a.drawn += 1;
      b.drawn += 1;
      a.points += drawPts;
      b.points += drawPts;
    }
  });

  return Object.values(table).map(t => ({
    ...t,
    pf: t.sets_won,
    pa: t.sets_lost,
    sets_diff: t.sets_won - t.sets_lost,
    games_diff: t.games_won - t.games_lost
  })).sort((a, b) =>
    b.points - a.points ||
    b.won - a.won ||
    b.sets_diff - a.sets_diff ||
    b.games_diff - a.games_diff ||
    b.sets_won - a.sets_won ||
    a.code.localeCompare(b.code)
  );
}

/**
 * 3. Rugby Bonus Points Standings
 */
export function calculateBonusPointsStandings({ teams, fixtures, rules = {}, defaultWin = 4, defaultDraw = 2 }) {
  const winPts = rules.win_points !== undefined ? Number(rules.win_points) : (defaultWin || 4);
  const drawPts = rules.draw_points !== undefined ? Number(rules.draw_points) : (defaultDraw || 2);
  const tryBonusThreshold = rules.try_bonus_threshold || 4;
  const losingBonusMargin = rules.losing_bonus_margin || 7;

  const table = {};
  teams.forEach(t => {
    table[t.id] = {
      ...t,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      pf: 0,
      pa: 0,
      diff: 0,
      tries_for: 0,
      try_bonus: 0,
      losing_bonus: 0,
      bonus_points: 0,
      bonus_pts: 0,
      points: 0
    };
  });

  fixtures.forEach(f => {
    const a = table[f.team_a_id];
    const b = table[f.team_b_id];
    if (!a || !b) return;

    a.played += 1;
    b.played += 1;

    const scoreA = f.score_a || 0;
    const scoreB = f.score_b || 0;
    a.pf += scoreA;
    a.pa += scoreB;
    b.pf += scoreB;
    b.pa += scoreA;

    const details = f.score_details || {};
    const triesA = details.tries_a !== undefined ? details.tries_a : (details.triesA || 0);
    const triesB = details.tries_b !== undefined ? details.tries_b : (details.triesB || 0);

    a.tries_for += triesA;
    b.tries_for += triesB;

    let bonusA = details.bonus_a || 0;
    let bonusB = details.bonus_b || 0;

    if (triesA >= tryBonusThreshold) {
      a.try_bonus += 1;
      bonusA += 1;
    }
    if (triesB >= tryBonusThreshold) {
      b.try_bonus += 1;
      bonusB += 1;
    }

    if (f.winner_id === f.team_a_id || (!f.winner_id && scoreA > scoreB)) {
      a.won += 1;
      a.points += winPts;
      b.lost += 1;

      if (scoreA - scoreB <= losingBonusMargin && scoreA - scoreB > 0) {
        b.losing_bonus += 1;
        bonusB += 1;
      }
    } else if (f.winner_id === f.team_b_id || (!f.winner_id && scoreB > scoreA)) {
      b.won += 1;
      b.points += winPts;
      a.lost += 1;

      if (scoreB - scoreA <= losingBonusMargin && scoreB - scoreA > 0) {
        a.losing_bonus += 1;
        bonusA += 1;
      }
    } else {
      a.drawn += 1;
      b.drawn += 1;
      a.points += drawPts;
      b.points += drawPts;
    }

    a.bonus_points += bonusA;
    a.bonus_pts = a.bonus_points;
    a.points += bonusA;
    b.bonus_points += bonusB;
    b.bonus_pts = b.bonus_points;
    b.points += bonusB;
  });

  return Object.values(table).map(t => ({
    ...t,
    diff: t.pf - t.pa
  })).sort((a, b) => b.points - a.points || b.diff - a.diff || b.tries_for - a.tries_for || a.code.localeCompare(b.code));
}

/**
 * 4. Cricket Standings with ICC Net Run Rate (NRR)
 * - ICC All-Out Rule: If a team is bowled out (wickets >= max_wickets or all_out === true),
 *   their overs faced for NRR equals the full match quota (max_overs), not the partial overs bowled.
 * - Super Over: Decides match winner & points without altering main-innings NRR runs/overs.
 * - No Result / Abandoned: Shares no_result_points and is excluded from NRR runs/overs.
 */
export function calculateCricketStandings({ teams, fixtures, rules = {}, defaultWin, defaultDraw }) {
  const winPts = rules.win_points !== undefined
    ? Number(rules.win_points)
    : (defaultWin !== undefined && defaultWin !== 3 ? Number(defaultWin) : 2);
  const tiePts = rules.tie_points !== undefined
    ? Number(rules.tie_points)
    : (rules.draw_points !== undefined ? Number(rules.draw_points) : (defaultDraw ?? 1));
  const noResultPts = rules.no_result_points !== undefined ? Number(rules.no_result_points) : tiePts;
  const lossPts = rules.loss_points !== undefined ? Number(rules.loss_points) : 0;
  const defaultOvers = Number(rules.default_overs) || 20;
  const defaultMaxWickets = Number(rules.max_wickets) || 10;

  const table = {};
  teams.forEach(t => {
    table[t.id] = {
      ...t,
      played: 0,
      won: 0,
      tied: 0,
      no_result: 0,
      drawn: 0,
      lost: 0,
      runs_for: 0,
      overs_faced: 0,
      wickets_lost: 0,
      runs_against: 0,
      overs_bowled: 0,
      wickets_taken: 0,
      pf: 0,
      pa: 0,
      nrr: 0.000,
      net_run_rate: 0.000,
      nrr_formatted: '+0.000',
      points: 0
    };
  });

  fixtures.forEach(f => {
    const a = table[f.team_a_id];
    const b = table[f.team_b_id];
    if (!a || !b) return;

    a.played += 1;
    b.played += 1;

    const details = f.score_details || {};
    const resultType = details.result_type || 'normal';

    if (resultType === 'no_result' || resultType === 'abandoned') {
      a.no_result += 1;
      b.no_result += 1;
      a.tied += 1;
      b.tied += 1;
      a.drawn += 1;
      b.drawn += 1;
      a.points += noResultPts;
      b.points += noResultPts;
      return;
    }

    if (resultType === 'walkover_a' || resultType === 'walkover_b') {
      if (resultType === 'walkover_a' || f.winner_id === f.team_a_id) {
        a.won += 1;
        a.points += winPts;
        b.lost += 1;
        b.points += lossPts;
      } else {
        b.won += 1;
        b.points += winPts;
        a.lost += 1;
        a.points += lossPts;
      }
      return;
    }

    const matchMaxOvers = Number(details.max_overs) || defaultOvers;
    const matchMaxWickets = Number(details.max_wickets) || defaultMaxWickets;

    const runsA = details.runs_a !== undefined ? (Number(details.runs_a) || 0) : (Number(f.score_a) || 0);
    const runsB = details.runs_b !== undefined ? (Number(details.runs_b) || 0) : (Number(f.score_b) || 0);
    const wicketsA = Number(details.wickets_a) || 0;
    const wicketsB = Number(details.wickets_b) || 0;

    const rawOversA = details.overs_a !== undefined && details.overs_a !== '' ? details.overs_a : matchMaxOvers;
    const rawOversB = details.overs_b !== undefined && details.overs_b !== '' ? details.overs_b : matchMaxOvers;

    const isAllOutA = Boolean(details.all_out_a) || wicketsA >= matchMaxWickets;
    const isAllOutB = Boolean(details.all_out_b) || wicketsB >= matchMaxWickets;

    // ICC NRR Rule: if a side is bowled all out, they are deemed to have faced their full quota of overs
    const decOversA = isAllOutA ? matchMaxOvers : parseCricketOvers(rawOversA).decimal;
    const decOversB = isAllOutB ? matchMaxOvers : parseCricketOvers(rawOversB).decimal;

    a.runs_for += runsA;
    a.overs_faced += decOversA;
    a.wickets_lost += wicketsA;
    a.runs_against += runsB;
    a.overs_bowled += decOversB;
    a.wickets_taken += wicketsB;

    b.runs_for += runsB;
    b.overs_faced += decOversB;
    b.wickets_lost += wicketsB;
    b.runs_against += runsA;
    b.overs_bowled += decOversA;
    b.wickets_taken += wicketsA;

    if (f.winner_id === f.team_a_id || (!f.winner_id && runsA > runsB)) {
      a.won += 1;
      a.points += winPts;
      b.lost += 1;
      b.points += lossPts;
    } else if (f.winner_id === f.team_b_id || (!f.winner_id && runsB > runsA)) {
      b.won += 1;
      b.points += winPts;
      a.lost += 1;
      a.points += lossPts;
    } else {
      a.tied += 1;
      b.tied += 1;
      a.drawn += 1;
      b.drawn += 1;
      a.points += tiePts;
      b.points += tiePts;
    }
  });

  return Object.values(table).map(t => {
    const runRateFor = t.overs_faced > 0 ? t.runs_for / t.overs_faced : 0;
    const runRateAgainst = t.overs_bowled > 0 ? t.runs_against / t.overs_bowled : 0;
    const nrr = runRateFor - runRateAgainst;
    const rawRounded = Number(nrr.toFixed(3));
    const roundedNrr = Object.is(rawRounded, -0) ? 0 : rawRounded;

    return {
      ...t,
      pf: t.runs_for,
      pa: t.runs_against,
      nrr: roundedNrr,
      net_run_rate: roundedNrr,
      nrr_formatted: `${roundedNrr >= 0 ? '+' : ''}${roundedNrr.toFixed(3)}`
    };
  }).sort((a, b) =>
    b.points - a.points ||
    b.won - a.won ||
    b.nrr - a.nrr ||
    b.runs_for - a.runs_for ||
    a.code.localeCompare(b.code)
  );
}
