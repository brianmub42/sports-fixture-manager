import { useState, useEffect } from 'react';
import { useFixtures, useUpdateScore, useSettings, useDeleteFixture, useUpdateFixtureStatus, useUpdateLiveScore } from '../hooks/useFixtures.js';
import { useLineups } from '../hooks/usePlayers.js';
import SportTag from '../components/SportTag.jsx';
import TeamPill from '../components/TeamPill.jsx';
import MatchTimerControl from '../components/MatchTimerControl.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { Target, ShieldAlert, Award, Check, Trash2, Radio, Play, Plus, Minus, RotateCcw } from 'lucide-react';
import { useToast } from '../contexts/ToastContext.jsx';
import {
  detectFixtureScoringSystem,
  getFixtureScoringRules,
  createInitialTennisDetails,
  computeTennisTotals,
  advanceTennisPoint,
  createInitialCricketDetails,
  parseOversValue,
  formatOversParts,
  applyCricketDelivery,
  computeCricketChaseSummary,
  formatTeamSideScore,
  formatMatchScoreSubline
} from '../utils/sportScoringUtils.js';

export default function LiveScores() {
  const { data: fixtures, isLoading } = useFixtures();
  const { data: settings } = useSettings();
  const { isAuthenticated } = useAuth();

  const [statusFilter, setStatusFilter] = useState('upcoming');
  const [sportFilter, setSportFilter] = useState('All');

  const availableSports = fixtures
    ? ['All', ...new Set(fixtures
        .filter(f => f.scoring_type !== 'placement')
        .map(f => f.sport_name)
      )]
    : ['All'];

  const activeFixturesCount = fixtures?.filter(f => (f.status === 'upcoming' || f.status === 'live' || f.status === 'in_progress') && f.scoring_type !== 'placement').length || 0;
  const liveCount = fixtures?.filter(f => (f.status === 'live' || f.status === 'in_progress') && f.scoring_type !== 'placement').length || 0;
  const completedCount = fixtures?.filter(f => (f.status === 'completed' || f.status === 'draw') && f.scoring_type !== 'placement').length || 0;

  const filteredFixtures = fixtures?.filter(f => {
    const isPlacement = f.scoring_type === 'placement';
    if (isPlacement) return false;

    const isLive = f.status === 'live' || f.status === 'in_progress';
    const statusMatch = statusFilter === 'upcoming'
      ? (f.status === 'upcoming' || isLive)
      : (f.status === 'completed' || f.status === 'draw');

    if (!statusMatch) return false;
    if (sportFilter !== 'All' && f.sport_name !== sportFilter) return false;
    return true;
  }) || [];

  if (isLoading) return <div className="text-center py-12 text-gray-400">Loading live scores...</div>;

  const showLineupsFeature = settings?.enable_player_registration;

  return (
    <div>
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 mb-6">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Radio className="text-rose-500 animate-pulse" />
            Live Match Control &amp; Scoring
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
            {isAuthenticated
              ? 'Log sets, innings, or match points, broadcast live scores, and manage match clocks in real time.'
              : 'Sign in via Official Access to update scores and log player points.'}
          </p>
        </div>
        <button className="k-btn text-xs shrink-0 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-750" onClick={() => window.location.reload()}>Refresh List</button>
      </div>

      <div className="flex flex-col gap-4 mb-6 border-b border-gray-100 dark:border-gray-850 pb-4">
        {/* Status Tabs */}
        <div className="flex gap-2">
          <button
            onClick={() => {
              setStatusFilter('upcoming');
              setSportFilter('All');
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
              statusFilter === 'upcoming'
                ? 'bg-blue-600 text-white dark:bg-white dark:text-gray-900 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800/50'
            }`}
          >
            <span>Active &amp; Upcoming ({activeFixturesCount})</span>
            {liveCount > 0 && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10px] font-black bg-rose-500 text-white animate-pulse">
                🔴 {liveCount} LIVE
              </span>
            )}
          </button>
          <button
            onClick={() => {
              setStatusFilter('completed');
              setSportFilter('All');
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              statusFilter === 'completed'
                ? 'bg-blue-600 text-white dark:bg-white dark:text-gray-900 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800/50'
            }`}
          >
            Completed &amp; Draws ({completedCount})
          </button>
        </div>

        {/* Sport Filters */}
        <div className="flex flex-wrap gap-2">
          {availableSports.map(s => (
            <button
              key={s}
              onClick={() => setSportFilter(s)}
              className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                sportFilter === s
                  ? 'bg-gray-950 text-white dark:bg-white dark:text-gray-950 shadow-sm'
                  : 'border border-gray-200 dark:border-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800/30'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 md:max-h-[750px] md:overflow-y-auto pr-2">
        {filteredFixtures.map(f => (
          <LiveMatchCard
            key={f.id}
            fixture={f}
            isAuthenticated={isAuthenticated}
            showLineups={showLineupsFeature}
          />
        ))}

        {filteredFixtures.length === 0 && (
          <div className="text-center py-16 bg-gray-50/50 dark:bg-gray-800/10 border border-dashed border-gray-200 dark:border-gray-800 rounded-xl text-gray-400">
            <Award className="w-12 h-12 mx-auto mb-3 text-gray-300 dark:text-gray-700 animate-pulse" />
            <h3 className="font-semibold text-sm">No Matches Found</h3>
            <p className="text-xs max-w-xs mx-auto mt-1 leading-relaxed">
              {statusFilter === 'upcoming'
                ? 'All matches are either completed or have not been generated yet.'
                : 'No matches have been completed yet.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function LiveMatchCard({ fixture, isAuthenticated, showLineups }) {
  const updateScore = useUpdateScore();
  const updateLiveScore = useUpdateLiveScore();
  const updateFixtureStatus = useUpdateFixtureStatus();
  const deleteFixture = useDeleteFixture();
  const { showToast } = useToast();

  const scoringSystem = detectFixtureScoringSystem(fixture);
  const scoringRules = getFixtureScoringRules(fixture);

  // Standard score state
  const [scoreA, setScoreA] = useState(fixture.score_a !== null ? fixture.score_a : 0);
  const [scoreB, setScoreB] = useState(fixture.score_b !== null ? fixture.score_b : 0);

  // Tennis (sets_games) state
  const [tennisDetails, setTennisDetails] = useState(() => createInitialTennisDetails(fixture, scoringRules));

  // Cricket (cricket_runs) state
  const [cricketDetails, setCricketDetails] = useState(() => createInitialCricketDetails(fixture, scoringRules));
  const [activeBattingSide, setActiveBattingSide] = useState(() => {
    const init = createInitialCricketDetails(fixture, scoringRules);
    return Number(init.current_innings) === 2 ? (init.batting_first === 'A' ? 'B' : 'A') : (init.batting_first || 'A');
  });

  // Sync state if fixture changes from websocket / query refetch
  useEffect(() => {
    if (fixture.score_a !== null) setScoreA(fixture.score_a);
    if (fixture.score_b !== null) setScoreB(fixture.score_b);
    if (scoringSystem === 'sets_games') {
      setTennisDetails(createInitialTennisDetails(fixture, scoringRules));
    } else if (scoringSystem === 'cricket_runs') {
      setCricketDetails(createInitialCricketDetails(fixture, scoringRules));
    }
  }, [fixture.score_a, fixture.score_b, JSON.stringify(fixture.score_details)]);

  const isLive = fixture.status === 'live' || fixture.status === 'in_progress';
  const isFinal = fixture.status === 'completed' || fixture.status === 'draw';

  const [selectedPlayerA, setSelectedPlayerA] = useState('');
  const [selectedPlayerB, setSelectedPlayerB] = useState('');
  const [logPointsA, setLogPointsA] = useState(1);
  const [logPointsB, setLogPointsB] = useState(1);

  const { data: lineup } = useLineups(showLineups ? fixture.id : null);
  const [saveStatus, setSaveStatus] = useState(null);

  const activePlayersA = lineup?.filter(l => l.team_id === fixture.team_a_id) || [];
  const activePlayersB = lineup?.filter(l => l.team_id === fixture.team_b_id) || [];

  const buildSubmissionPayload = (asFinal = false, overrideDetails = null) => {
    if (scoringSystem === 'sets_games') {
      const details = overrideDetails || tennisDetails;
      const totals = computeTennisTotals(details, scoringRules, asFinal);
      let winnerId = null;
      if (asFinal) {
        if (details.result_type === 'walkover_a' || details.result_type === 'retired_b') winnerId = fixture.team_a_id;
        else if (details.result_type === 'walkover_b' || details.result_type === 'retired_a') winnerId = fixture.team_b_id;
        else if (totals.setsA > totals.setsB) winnerId = fixture.team_a_id;
        else if (totals.setsB > totals.setsA) winnerId = fixture.team_b_id;
      }
      return {
        score_a: totals.setsA,
        score_b: totals.setsB,
        score_details: {
          ...details,
          sets_a: totals.setsA,
          sets_b: totals.setsB,
          games_a: totals.gamesA,
          games_b: totals.gamesB,
          summary: totals.summary
        },
        winner_id: winnerId
      };
    }

    if (scoringSystem === 'cricket_runs') {
      const details = overrideDetails || cricketDetails;
      const runsA = Number(details.runs_a) || 0;
      const runsB = Number(details.runs_b) || 0;
      let winnerId = null;
      if (asFinal) {
        if (details.result_type === 'super_over_a' || details.result_type === 'walkover_a') winnerId = fixture.team_a_id;
        else if (details.result_type === 'super_over_b' || details.result_type === 'walkover_b') winnerId = fixture.team_b_id;
        else if (details.result_type !== 'no_result' && details.result_type !== 'abandoned') {
          if (runsA > runsB) winnerId = fixture.team_a_id;
          else if (runsB > runsA) winnerId = fixture.team_b_id;
        }
      }
      return {
        score_a: runsA,
        score_b: runsB,
        score_details: {
          ...details,
          current_innings: activeBattingSide === (details.batting_first || 'A') ? 1 : 2
        },
        winner_id: winnerId
      };
    }

    return {
      score_a: scoreA,
      score_b: scoreB
    };
  };

  const handleToggleLiveStatus = (newStatus) => {
    setSaveStatus('saving');
    updateFixtureStatus.mutate({ id: fixture.id, status: newStatus }, {
      onSuccess: () => {
        setSaveStatus('saved');
        setTimeout(() => setSaveStatus(null), 2500);
        showToast(`Match status updated to ${newStatus.toUpperCase()}!`, 'success');
      },
      onError: (err) => {
        setSaveStatus('error');
        setTimeout(() => setSaveStatus(null), 3000);
        alert('Failed to update status: ' + err.message);
      }
    });
  };

  const handleBroadcastLive = (customDetails = null) => {
    const payload = buildSubmissionPayload(false, customDetails);
    setSaveStatus('saving');
    updateLiveScore.mutate({
      id: fixture.id,
      ...payload
    }, {
      onSuccess: () => {
        setSaveStatus('saved');
        setTimeout(() => setSaveStatus(null), 2500);
        showToast('Live score broadcasted to screens & fans!', 'success');
      },
      onError: (err) => {
        setSaveStatus('error');
        setTimeout(() => setSaveStatus(null), 3000);
        alert('Failed to broadcast score: ' + err.message);
      }
    });
  };

  const handleSaveResult = (customDetails = null) => {
    const payload = buildSubmissionPayload(true, customDetails);
    setSaveStatus('saving');
    updateScore.mutate({
      id: fixture.id,
      ...payload,
      is_final: true,
      is_correction: isFinal
    }, {
      onSuccess: () => {
        setSaveStatus('saved');
        setTimeout(() => setSaveStatus(null), 3000);
        showToast('Final score saved and verified!', 'success');
      },
      onError: (err) => {
        setSaveStatus('error');
        setTimeout(() => setSaveStatus(null), 3000);
        alert('Failed to save final score: ' + (err?.response?.data?.error || err.message));
      }
    });
  };

  const handleLogPlayerPoints = (teamSide) => {
    const isTeamA = teamSide === 'A';
    const playerId = isTeamA ? selectedPlayerA : selectedPlayerB;
    const points = parseInt(isTeamA ? logPointsA : logPointsB, 10) || 1;

    if (!playerId) {
      alert('Please select a player to log points.');
      return;
    }

    let nextPayload;
    if (scoringSystem === 'cricket_runs') {
      const updatedCricket = {
        ...cricketDetails,
        runs_a: isTeamA ? (Number(cricketDetails.runs_a) || 0) + points : Number(cricketDetails.runs_a) || 0,
        runs_b: !isTeamA ? (Number(cricketDetails.runs_b) || 0) + points : Number(cricketDetails.runs_b) || 0
      };
      setCricketDetails(updatedCricket);
      nextPayload = buildSubmissionPayload(false, updatedCricket);
    } else {
      const newScoreA = isTeamA ? (scoreA + points) : scoreA;
      const newScoreB = isTeamA ? scoreB : (scoreB + points);
      setScoreA(newScoreA);
      setScoreB(newScoreB);
      nextPayload = { score_a: newScoreA, score_b: newScoreB };
    }

    setSaveStatus('saving');
    updateLiveScore.mutate({
      id: fixture.id,
      ...nextPayload,
      playerId,
      pointsScored: points
    }, {
      onSuccess: () => {
        setSaveStatus('saved');
        setTimeout(() => setSaveStatus(null), 3000);
        showToast('Points logged for player!', 'success');
      },
      onError: () => {
        setSaveStatus('error');
        setTimeout(() => setSaveStatus(null), 3000);
      }
    });

    if (isTeamA) setSelectedPlayerA('');
    else setSelectedPlayerB('');
  };

  const handleDelete = () => {
    if (window.confirm('Are you sure you want to delete this match? This will permanently delete the fixture, lineups, and all stats associated with it.')) {
      setSaveStatus('saving');
      deleteFixture.mutate(fixture.id, {
        onSuccess: () => {
          setSaveStatus('saved');
          setTimeout(() => setSaveStatus(null), 3000);
          showToast('Match deleted successfully!', 'success');
        },
        onError: () => {
          setSaveStatus('error');
          setTimeout(() => setSaveStatus(null), 3000);
        }
      });
    }
  };

  // Tennis Set Helpers
  const updateTennisSetGame = (setIdx, sideIdx, newVal) => {
    const cleanVal = Math.max(0, parseInt(newVal, 10) || 0);
    setTennisDetails((prev) => {
      const nextSets = prev.sets.map((pair, i) => (i === setIdx ? (sideIdx === 0 ? [cleanVal, pair[1]] : [pair[0], cleanVal]) : [...pair]));
      return { ...prev, sets: nextSets };
    });
  };

  const updateTennisTiebreak = (setIdx, sideIdx, val) => {
    const cleanVal = val === '' ? '' : Math.max(0, parseInt(val, 10) || 0);
    setTennisDetails((prev) => {
      const nextTbs = (prev.tiebreaks || []).map((t) => (Array.isArray(t) ? [...t] : ['', '']));
      while (nextTbs.length <= setIdx) nextTbs.push(['', '']);
      nextTbs[setIdx][sideIdx] = cleanVal;
      return { ...prev, tiebreaks: nextTbs };
    });
  };

  const addTennisSetSlot = () => {
    setTennisDetails((prev) => {
      if ((prev.sets || []).length >= 5) return prev;
      return {
        ...prev,
        sets: [...(prev.sets || []), [0, 0]],
        tiebreaks: [...(prev.tiebreaks || []), ['', '']]
      };
    });
  };

  const tennisTotals = scoringSystem === 'sets_games'
    ? computeTennisTotals(tennisDetails, scoringRules, isFinal)
    : null;

  const cricketChaseText = scoringSystem === 'cricket_runs'
    ? computeCricketChaseSummary(
        cricketDetails,
        fixture.team_a_name || fixture.team_a_code,
        fixture.team_b_name || fixture.team_b_code,
        fixture.status
      )
    : '';

  return (
    <div className={`k-card p-4 space-y-4 transition-all ${
      isLive ? 'border-rose-500/60 dark:border-rose-500/50 shadow-md shadow-rose-500/5 ring-1 ring-rose-500/30 bg-rose-50/10 dark:bg-rose-950/10' : ''
    }`}>
      <div className="flex flex-wrap justify-between items-center gap-2 pb-3 border-b border-gray-100 dark:border-gray-800">
        <div className="flex items-center gap-2 flex-wrap">
          <SportTag sport={fixture.sport_name} />
          {scoringSystem === 'sets_games' && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-lime-100 text-lime-800 dark:bg-lime-950/50 dark:text-lime-300 border border-lime-200 dark:border-lime-800">
              🎾 Sets &amp; Games
            </span>
          )}
          {scoringSystem === 'cricket_runs' && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
              🏏 {cricketDetails.max_overs} Overs · NRR
            </span>
          )}
          {isLive && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-rose-500 text-white animate-pulse">
              <span className="w-1.5 h-1.5 rounded-full bg-white" />
              LIVE IN PLAY
            </span>
          )}
          {fixture.status === 'completed' && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-green-500/10 text-green-600 dark:text-green-400">Completed</span>
          )}
          {fixture.status === 'draw' && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-500/10 text-orange-600 dark:text-orange-400">
              {scoringSystem === 'cricket_runs' ? 'Tied / NR' : 'Draw'}
            </span>
          )}
          {fixture.round && (
            <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded">
              {fixture.round}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {isAuthenticated && !isFinal && (
            isLive ? (
              <button
                onClick={() => handleToggleLiveStatus('upcoming')}
                className="px-2 py-0.5 text-[10px] font-bold rounded bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 transition-colors cursor-pointer"
                title="Pause match / set status back to upcoming"
              >
                Set Upcoming
              </button>
            ) : (
              <button
                onClick={() => handleToggleLiveStatus('live')}
                className="px-2.5 py-1 text-[11px] font-black rounded-lg bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1 transition-all shadow-sm cursor-pointer"
                title="Start match and notify spectators that match is live"
              >
                <Play size={10} className="fill-white" />
                <span>{scoringSystem === 'tennis' || scoringSystem === 'sets_games' ? 'START MATCH (LIVE)' : scoringSystem === 'cricket_runs' ? 'START INNINGS (LIVE)' : 'KICK OFF (GO LIVE)'}</span>
              </button>
            )
          )}
          <span className="text-xs text-gray-400 font-mono">
            {(fixture.time || (fixture.scheduled_at?.includes('Z') ? new Date(fixture.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : fixture.scheduled_at?.slice(11, 16))) || ''} · {fixture.venue_name}
          </span>
        </div>
      </div>

      {saveStatus && (
        <div className={`text-xs p-2.5 rounded-lg flex items-center justify-center gap-1.5 animate-in fade-in slide-in-from-top-2 duration-200 ${
          saveStatus === 'saved' ? 'bg-green-500/10 border border-green-500/20 text-green-600 dark:text-green-400' :
          saveStatus === 'saving' ? 'bg-blue-500/10 border border-blue-500/20 text-blue-600 dark:text-blue-400' :
          'bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400'
        }`}>
          {saveStatus === 'saved' && <Check size={14} />}
          {saveStatus === 'saving' && <span className="w-3.5 h-3.5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin shrink-0" />}
          {saveStatus === 'error' && <ShieldAlert size={14} />}
          <span>
            {saveStatus === 'saved' ? 'Score updated successfully!' :
             saveStatus === 'saving' ? 'Updating match...' :
             'Failed to update match. Please try again.'}
          </span>
        </div>
      )}

      {/* ====================================================================
          1. TENNIS / SETS & GAMES SCOREPAD
         ==================================================================== */}
      {scoringSystem === 'sets_games' ? (
        <div className="space-y-3 my-2">
          {/* Live Sets Summary Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-lime-50/70 dark:bg-lime-950/20 border border-lime-200/80 dark:border-lime-900/40">
            <div className="flex items-center gap-3 text-xs font-semibold text-gray-700 dark:text-gray-200">
              <span>Sets Won: <strong className="text-sm font-black text-lime-700 dark:text-lime-300">{tennisTotals.setsA} - {tennisTotals.setsB}</strong></span>
              <span className="text-gray-300 dark:text-gray-700">|</span>
              <span>Games: <strong>{tennisTotals.gamesA} - {tennisTotals.gamesB}</strong></span>
              {tennisTotals.summary && (
                <>
                  <span className="text-gray-300 dark:text-gray-700">|</span>
                  <span className="font-mono text-lime-700 dark:text-lime-300">{tennisTotals.summary}</span>
                </>
              )}
            </div>
            {isAuthenticated && tennisDetails.sets.length < 5 && (
              <button
                type="button"
                onClick={addTennisSetSlot}
                className="text-[11px] font-bold px-2 py-0.5 rounded bg-white dark:bg-gray-800 border border-lime-300 dark:border-lime-800 text-lime-700 dark:text-lime-300 hover:bg-lime-100/50 cursor-pointer"
              >
                + Add Set {tennisDetails.sets.length + 1}
              </button>
            )}
          </div>

          {/* Set-by-Set Scoreboard Table */}
          <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900/60">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-gray-50 dark:bg-gray-800/70 border-b border-gray-200 dark:border-gray-800 text-gray-500 dark:text-gray-400">
                  <th className="text-left py-2 px-3 font-semibold min-w-[140px]">Player / Team</th>
                  <th className="text-center py-2 px-2 font-bold text-lime-700 dark:text-lime-400 w-14">Sets</th>
                  {tennisDetails.sets.map((_, idx) => (
                    <th key={idx} className="text-center py-2 px-2 font-semibold min-w-[88px]">Set {idx + 1}</th>
                  ))}
                  {isAuthenticated && <th className="text-center py-2 px-2 font-semibold w-24">Live Pt</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {[
                  { side: 'A', sideIdx: 0, code: fixture.team_a_code, name: fixture.team_a_name, logo: fixture.team_a_logo, setsWon: tennisTotals.setsA },
                  { side: 'B', sideIdx: 1, code: fixture.team_b_code, name: fixture.team_b_name, logo: fixture.team_b_logo, setsWon: tennisTotals.setsB }
                ].map((row) => (
                  <tr key={row.side}>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-1.5">
                        {isLive && tennisDetails.serving === row.side && (
                          <span title="Serving" className="text-[11px]">🎾</span>
                        )}
                        <TeamPill code={row.code} name={row.name} logoUrl={row.logo} />
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-lime-100/80 dark:bg-lime-950/50 text-lime-900 dark:text-lime-200 text-base font-black tabular-nums">
                        {row.setsWon}
                      </span>
                    </td>
                    {tennisDetails.sets.map((pair, setIdx) => {
                      const val = pair[row.sideIdx] ?? 0;
                      const isTiebreakScore = (pair[0] === 7 && pair[1] === 6) || (pair[0] === 6 && pair[1] === 7);
                      const tbVal = tennisDetails.tiebreaks?.[setIdx]?.[row.sideIdx] ?? '';
                      return (
                        <td key={setIdx} className="py-2 px-2 text-center">
                          {isAuthenticated ? (
                            <div className="flex flex-col items-center gap-1">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => updateTennisSetGame(setIdx, row.sideIdx, val - 1)}
                                  className="w-6 h-6 rounded bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 font-bold text-gray-600 dark:text-gray-300 flex items-center justify-center cursor-pointer"
                                >
                                  <Minus size={11} />
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  max={30}
                                  value={val}
                                  onChange={(e) => updateTennisSetGame(setIdx, row.sideIdx, e.target.value)}
                                  className="w-11 h-7 text-center font-bold text-sm rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 tabular-nums"
                                />
                                <button
                                  type="button"
                                  onClick={() => updateTennisSetGame(setIdx, row.sideIdx, val + 1)}
                                  className="w-6 h-6 rounded bg-lime-100 hover:bg-lime-200 dark:bg-lime-950/60 dark:hover:bg-lime-900/60 font-bold text-lime-800 dark:text-lime-300 flex items-center justify-center cursor-pointer"
                                >
                                  <Plus size={11} />
                                </button>
                              </div>
                              {isTiebreakScore && (
                                <input
                                  type="number"
                                  min={0}
                                  placeholder="TB"
                                  title="Tiebreak points"
                                  value={tbVal}
                                  onChange={(e) => updateTennisTiebreak(setIdx, row.sideIdx, e.target.value)}
                                  className="w-12 h-5 text-center text-[10px] rounded border border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
                                />
                              )}
                            </div>
                          ) : (
                            <span className="text-base font-bold tabular-nums">{val}</span>
                          )}
                        </td>
                      );
                    })}
                    {isAuthenticated && (
                      <td className="py-2 px-2 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <span className="w-8 py-1 rounded bg-gray-100 dark:bg-gray-800 font-mono font-black text-xs text-gray-800 dark:text-gray-100">
                            {tennisDetails.current_game?.[row.side === 'A' ? 'a' : 'b'] || '0'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setTennisDetails((prev) => advanceTennisPoint(prev, row.side, scoringRules))}
                            className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white font-bold text-[10px] cursor-pointer"
                            title="Award next court point (0 → 15 → 30 → 40 → AD → Game)"
                          >
                            +Pt
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {isAuthenticated && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <label className="text-gray-500 dark:text-gray-400 font-medium">Match Outcome:</label>
                <select
                  value={tennisDetails.result_type || 'normal'}
                  onChange={(e) => setTennisDetails((prev) => ({ ...prev, result_type: e.target.value }))}
                  className="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-medium"
                >
                  <option value="normal">Normal Completion</option>
                  <option value="retired_a">{fixture.team_a_name} Retired ({fixture.team_b_name} Wins)</option>
                  <option value="retired_b">{fixture.team_b_name} Retired ({fixture.team_a_name} Wins)</option>
                  <option value="walkover_a">Walkover — {fixture.team_a_name} Wins</option>
                  <option value="walkover_b">Walkover — {fixture.team_b_name} Wins</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTennisDetails((prev) => ({ ...prev, serving: prev.serving === 'A' ? 'B' : 'A' }))}
                  className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 text-[11px] text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
                >
                  🎾 Toggle Server
                </button>
                <button
                  type="button"
                  onClick={() => setTennisDetails((prev) => ({ ...prev, current_game: { a: '0', b: '0' } }))}
                  className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 text-[11px] text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw size={11} /> Reset Pt
                </button>
              </div>
            </div>
          )}
        </div>

      /* ====================================================================
          2. CRICKET (RUNS, WICKETS, OVERS & ICC NRR) SCORECARD
         ==================================================================== */
      ) : scoringSystem === 'cricket_runs' ? (
        <div className="space-y-3 my-2">
          {/* Live Chase / Result Status Bar */}
          {cricketChaseText && (
            <div className="px-3 py-2 rounded-xl bg-sky-50/80 dark:bg-sky-950/25 border border-sky-200/80 dark:border-sky-900/50 flex items-center justify-between gap-2 text-xs font-semibold text-sky-900 dark:text-sky-200">
              <span>🏏 {cricketChaseText}</span>
              <span className="text-[10px] font-mono opacity-80">Quota: {cricketDetails.max_overs} ov</span>
            </div>
          )}

          {/* Two-Innings Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              {
                side: 'A',
                code: fixture.team_a_code,
                name: fixture.team_a_name,
                logo: fixture.team_a_logo,
                runs: cricketDetails.runs_a,
                wickets: cricketDetails.wickets_a,
                overs: cricketDetails.overs_a,
                allOut: cricketDetails.all_out_a
              },
              {
                side: 'B',
                code: fixture.team_b_code,
                name: fixture.team_b_name,
                logo: fixture.team_b_logo,
                runs: cricketDetails.runs_b,
                wickets: cricketDetails.wickets_b,
                overs: cricketDetails.overs_b,
                allOut: cricketDetails.all_out_b
              }
            ].map((inn) => {
              const parsedOv = parseOversValue(inn.overs);
              const crr = parsedOv.decimal > 0 ? (inn.runs / parsedOv.decimal).toFixed(2) : '0.00';
              const isActiveBat = activeBattingSide === inn.side;
              const rKey = inn.side === 'A' ? 'runs_a' : 'runs_b';
              const wKey = inn.side === 'A' ? 'wickets_a' : 'wickets_b';
              const oKey = inn.side === 'A' ? 'overs_a' : 'overs_b';
              const aoKey = inn.side === 'A' ? 'all_out_a' : 'all_out_b';

              return (
                <div
                  key={inn.side}
                  onClick={() => isAuthenticated && setActiveBattingSide(inn.side)}
                  className={`p-3 rounded-xl border transition-all ${
                    isAuthenticated && isActiveBat
                      ? 'border-sky-500 bg-sky-50/30 dark:bg-sky-950/15 ring-1 ring-sky-500/30'
                      : 'border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-1.5">
                      <TeamPill code={inn.code} name={inn.name} logoUrl={inn.logo} />
                      {isAuthenticated && isActiveBat && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white">Batting</span>
                      )}
                    </div>
                    <div className="text-right">
                      <div className="text-xl font-black tabular-nums text-gray-900 dark:text-white">
                        {inn.runs}/{inn.wickets}
                        <span className="text-xs font-mono font-semibold text-gray-500 dark:text-gray-400 ml-1.5">
                          ({parsedOv.display} ov)
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-gray-400">
                        CRR: {crr} {inn.allOut ? `• All Out (${cricketDetails.max_overs}.0 ov NRR)` : ''}
                      </div>
                    </div>
                  </div>

                  {isAuthenticated && (
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-gray-100 dark:border-gray-800" onClick={(e) => e.stopPropagation()}>
                      {/* Runs Input */}
                      <div>
                        <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Runs</label>
                        <input
                          type="number"
                          min={0}
                          value={inn.runs}
                          onChange={(e) => {
                            const v = Math.max(0, parseInt(e.target.value, 10) || 0);
                            setCricketDetails((prev) => ({ ...prev, [rKey]: v }));
                          }}
                          className="w-full px-2 py-1 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold text-center tabular-nums"
                        />
                      </div>

                      {/* Wickets Input */}
                      <div>
                        <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Wickets (/{cricketDetails.max_wickets})</label>
                        <input
                          type="number"
                          min={0}
                          max={cricketDetails.max_wickets}
                          value={inn.wickets}
                          onChange={(e) => {
                            const w = Math.min(cricketDetails.max_wickets, Math.max(0, parseInt(e.target.value, 10) || 0));
                            setCricketDetails((prev) => ({
                              ...prev,
                              [wKey]: w,
                              [aoKey]: w >= cricketDetails.max_wickets ? true : prev[aoKey]
                            }));
                          }}
                          className="w-full px-2 py-1 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold text-center tabular-nums"
                        />
                      </div>

                      {/* Overs.Balls Split Inputs */}
                      <div>
                        <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Overs . Balls</label>
                        <div className="flex items-center gap-0.5">
                          <input
                            type="number"
                            min={0}
                            max={cricketDetails.max_overs}
                            value={parsedOv.overs}
                            onChange={(e) => {
                              const nextOv = Math.min(cricketDetails.max_overs, Math.max(0, parseInt(e.target.value, 10) || 0));
                              const nextBalls = nextOv >= cricketDetails.max_overs ? 0 : parsedOv.balls;
                              setCricketDetails((prev) => ({ ...prev, [oKey]: formatOversParts(nextOv, nextBalls) }));
                            }}
                            className="w-full px-1.5 py-1 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold text-center tabular-nums"
                            title="Completed Overs"
                          />
                          <span className="font-black text-gray-400">.</span>
                          <input
                            type="number"
                            min={0}
                            max={5}
                            value={parsedOv.balls}
                            onChange={(e) => {
                              const nextBalls = Math.max(0, parseInt(e.target.value, 10) || 0);
                              setCricketDetails((prev) => ({ ...prev, [oKey]: formatOversParts(parsedOv.overs, nextBalls) }));
                            }}
                            className="w-11 px-1 py-1 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold text-center tabular-nums"
                            title="Balls in current over (0-5)"
                          />
                        </div>
                      </div>

                      {/* All Out Toggle */}
                      <div className="col-span-3 flex items-center justify-between pt-1">
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-gray-600 dark:text-gray-300 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={Boolean(inn.allOut)}
                            onChange={(e) => setCricketDetails((prev) => ({ ...prev, [aoKey]: e.target.checked }))}
                            className="rounded text-sky-600"
                          />
                          <span>Bowled All Out (counts full {cricketDetails.max_overs} ov in NRR)</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* 1-Tap Ball-by-Ball Delivery Scorer */}
          {isAuthenticated && (
            <div className="p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-800 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-gray-600 dark:text-gray-300">
                  ⚡ Quick Ball-by-Ball Scorer ({activeBattingSide === 'A' ? fixture.team_a_name : fixture.team_b_name} Batting):
                </span>
                <div className="flex items-center gap-2">
                  <label className="text-gray-500">Batted 1st:</label>
                  <select
                    value={cricketDetails.batting_first || 'A'}
                    onChange={(e) => setCricketDetails((prev) => ({ ...prev, batting_first: e.target.value }))}
                    className="px-2 py-0.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-[11px] font-semibold"
                  >
                    <option value="A">{fixture.team_a_name}</option>
                    <option value="B">{fixture.team_b_name}</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { code: '0', label: '• Dot (0)', cls: 'bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-700' },
                  { code: '1', label: '+1 Run', cls: 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800' },
                  { code: '2', label: '+2 Runs', cls: 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800' },
                  { code: '3', label: '+3 Runs', cls: 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800' },
                  { code: '4', label: 'FOUR (+4)', cls: 'bg-emerald-600 text-white border-emerald-600' },
                  { code: '6', label: 'SIX (+6)', cls: 'bg-indigo-600 text-white border-indigo-600' },
                  { code: 'WD', label: 'Wide (+1)', cls: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800' },
                  { code: 'NB', label: 'No Ball (+1)', cls: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800' },
                  { code: 'W', label: 'WICKET!', cls: 'bg-rose-600 text-white border-rose-600' }
                ].map((btn) => (
                  <button
                    key={btn.code}
                    type="button"
                    onClick={() => setCricketDetails((prev) => applyCricketDelivery(prev, activeBattingSide, btn.code))}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border shadow-2xs hover:opacity-90 transition-all cursor-pointer ${btn.cls}`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-gray-200/60 dark:border-gray-700/60 text-xs">
                <div className="flex items-center gap-2">
                  <label className="text-gray-500 dark:text-gray-400 font-medium">Match Result Type:</label>
                  <select
                    value={cricketDetails.result_type || 'normal'}
                    onChange={(e) => setCricketDetails((prev) => ({ ...prev, result_type: e.target.value }))}
                    className="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-medium"
                  >
                    <option value="normal">Normal Result</option>
                    <option value="tie">Match Tied (Share Points)</option>
                    <option value="super_over_a">Tied — {fixture.team_a_name} Won Super Over</option>
                    <option value="super_over_b">Tied — {fixture.team_b_name} Won Super Over</option>
                    <option value="no_result">No Result / Abandoned (Share Points)</option>
                    <option value="walkover_a">Walkover — {fixture.team_a_name} Wins</option>
                    <option value="walkover_b">Walkover — {fixture.team_b_name} Wins</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>

      /* ====================================================================
          3. STANDARD POINTS / RUGBY BONUS SCORE INPUTS
         ==================================================================== */
      ) : (
        <div className="flex items-center gap-6 justify-center my-4">
          {/* Team A */}
          <div className="text-center flex flex-col items-center flex-1">
            <TeamPill code={fixture.team_a_code} name={fixture.team_a_name} logoUrl={fixture.team_a_logo} />
            {isAuthenticated ? (
              <div className="flex flex-col items-center gap-1.5 mt-2">
                <input
                  type="number"
                  className="k-score-input text-center text-2xl font-bold"
                  value={scoreA}
                  onChange={(e) => setScoreA(parseInt(e.target.value, 10) || 0)}
                />
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setScoreA(s => Math.max(0, s - 1))}
                    className="w-7 h-6 flex items-center justify-center bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 rounded text-xs font-bold text-gray-600 dark:text-gray-300 cursor-pointer"
                  >
                    -1
                  </button>
                  <button
                    type="button"
                    onClick={() => setScoreA(s => s + 1)}
                    className="w-7 h-6 flex items-center justify-center bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/40 rounded text-xs font-bold text-blue-600 dark:text-blue-400 cursor-pointer"
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    onClick={() => setScoreA(s => s + 2)}
                    className="w-7 h-6 flex items-center justify-center bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/40 rounded text-xs font-bold text-blue-600 dark:text-blue-400 cursor-pointer"
                  >
                    +2
                  </button>
                  <button
                    type="button"
                    onClick={() => setScoreA(s => s + 3)}
                    className="w-7 h-6 flex items-center justify-center bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/40 rounded text-xs font-bold text-blue-600 dark:text-blue-400 cursor-pointer"
                  >
                    +3
                  </button>
                </div>
              </div>
            ) : (
              <span className="text-3xl font-extrabold mt-2 tabular-nums">
                {fixture.score_a !== null ? formatTeamSideScore(fixture, 'A').primary : '—'}
              </span>
            )}
          </div>

          <span className="text-lg font-bold text-gray-400 font-mono">VS</span>

          {/* Team B */}
          <div className="text-center flex flex-col items-center flex-1">
            <TeamPill code={fixture.team_b_code} name={fixture.team_b_name} logoUrl={fixture.team_b_logo} />
            {isAuthenticated ? (
              <div className="flex flex-col items-center gap-1.5 mt-2">
                <input
                  type="number"
                  className="k-score-input text-center text-2xl font-bold"
                  value={scoreB}
                  onChange={(e) => setScoreB(parseInt(e.target.value, 10) || 0)}
                />
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setScoreB(s => Math.max(0, s - 1))}
                    className="w-7 h-6 flex items-center justify-center bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 rounded text-xs font-bold text-gray-600 dark:text-gray-300 cursor-pointer"
                  >
                    -1
                  </button>
                  <button
                    type="button"
                    onClick={() => setScoreB(s => s + 1)}
                    className="w-7 h-6 flex items-center justify-center bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/40 rounded text-xs font-bold text-blue-600 dark:text-blue-400 cursor-pointer"
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    onClick={() => setScoreB(s => s + 2)}
                    className="w-7 h-6 flex items-center justify-center bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/40 rounded text-xs font-bold text-blue-600 dark:text-blue-400 cursor-pointer"
                  >
                    +2
                  </button>
                  <button
                    type="button"
                    onClick={() => setScoreB(s => s + 3)}
                    className="w-7 h-6 flex items-center justify-center bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/40 rounded text-xs font-bold text-blue-600 dark:text-blue-400 cursor-pointer"
                  >
                    +3
                  </button>
                </div>
              </div>
            ) : (
              <span className="text-3xl font-extrabold mt-2 tabular-nums">
                {fixture.score_b !== null ? formatTeamSideScore(fixture, 'B').primary : '—'}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Scorer Logging Panels (Visible if player sheets enabled) */}
      {isAuthenticated && showLineups && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-3 bg-gray-50/50 dark:bg-gray-850/20 rounded-xl border border-gray-100 dark:border-gray-800">
          <div className="space-y-2">
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-1">
              <Target size={12} className="text-blue-500" />
              <span>Log {fixture.team_a_name} Scorer</span>
            </div>
            <div className="flex gap-1.5">
              <select
                value={selectedPlayerA}
                onChange={(e) => setSelectedPlayerA(e.target.value)}
                className="flex-1 px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
              >
                <option value="">Select Scorer...</option>
                {activePlayersA.map(p => (
                  <option key={p.player_id} value={p.player_id}>
                    #{p.jersey_number || '—'} {p.player_name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                value={logPointsA}
                onChange={(e) => setLogPointsA(parseInt(e.target.value, 10) || 1)}
                className="w-12 px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs text-center font-bold"
                placeholder="Pts"
                min="1"
              />
              <button
                onClick={() => handleLogPlayerPoints('A')}
                className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded text-xs font-semibold shrink-0 cursor-pointer"
              >
                Log
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-1">
              <Target size={12} className="text-red-500" />
              <span>Log {fixture.team_b_name} Scorer</span>
            </div>
            <div className="flex gap-1.5">
              <select
                value={selectedPlayerB}
                onChange={(e) => setSelectedPlayerB(e.target.value)}
                className="flex-1 px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
              >
                <option value="">Select Scorer...</option>
                {activePlayersB.map(p => (
                  <option key={p.player_id} value={p.player_id}>
                    #{p.jersey_number || '—'} {p.player_name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                value={logPointsB}
                onChange={(e) => setLogPointsB(parseInt(e.target.value, 10) || 1)}
                className="w-12 px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs text-center font-bold"
                placeholder="Pts"
                min="1"
              />
              <button
                onClick={() => handleLogPlayerPoints('B')}
                className="px-2.5 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded text-xs font-semibold shrink-0 cursor-pointer"
              >
                Log
              </button>
            </div>
          </div>
        </div>
      )}

      {isAuthenticated && (
        <div className="flex flex-wrap gap-2 justify-center pt-2 border-t border-gray-100 dark:border-gray-800/60">
          {isLive && (
            <button
              className="k-btn bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
              onClick={() => handleBroadcastLive()}
              title="Broadcast current live score without finishing the game"
            >
              <Radio size={12} className="animate-pulse" />
              <span>Broadcast Live Score</span>
            </button>
          )}

          <button
            className="k-btn k-btn-primary text-xs cursor-pointer font-semibold"
            onClick={() => handleSaveResult()}
          >
            {isFinal ? 'Update Final Score' : '🏁 Save Final Score'}
          </button>

          {scoringSystem === 'sets_games' ? (
            <>
              <button
                className="k-btn text-xs border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
                onClick={() => {
                  const woDetails = { ...tennisDetails, sets: [], result_type: 'walkover_b' };
                  setTennisDetails(woDetails);
                  handleSaveResult(woDetails);
                }}
              >
                Walkover → {fixture.team_b_code || 'Team B'}
              </button>
              <button
                className="k-btn text-xs border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
                onClick={() => {
                  const woDetails = { ...tennisDetails, sets: [], result_type: 'walkover_a' };
                  setTennisDetails(woDetails);
                  handleSaveResult(woDetails);
                }}
              >
                Walkover → {fixture.team_a_code || 'Team A'}
              </button>
            </>
          ) : scoringSystem === 'cricket_runs' ? (
            <>
              <button
                className="k-btn text-xs border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
                onClick={() => {
                  const nrDetails = { ...cricketDetails, result_type: 'no_result' };
                  setCricketDetails(nrDetails);
                  handleSaveResult(nrDetails);
                }}
              >
                No Result (Abandoned)
              </button>
            </>
          ) : (
            <>
              <button
                className="k-btn text-xs border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800"
                onClick={() => {
                  setScoreA(0);
                  setScoreB(20);
                  setSaveStatus('saving');
                  updateScore.mutate({ id: fixture.id, score_a: 0, score_b: 20, is_final: true, is_correction: isFinal }, {
                    onSuccess: () => {
                      setSaveStatus('saved');
                      setTimeout(() => setSaveStatus(null), 3000);
                      showToast('Forfeit applied successfully!', 'success');
                    },
                    onError: () => {
                      setSaveStatus('error');
                      setTimeout(() => setSaveStatus(null), 3000);
                    }
                  });
                }}
              >
                Forfeit Team A (0-20)
              </button>
              <button
                className="k-btn text-xs border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800"
                onClick={() => {
                  setScoreA(20);
                  setScoreB(0);
                  setSaveStatus('saving');
                  updateScore.mutate({ id: fixture.id, score_a: 20, score_b: 0, is_final: true, is_correction: isFinal }, {
                    onSuccess: () => {
                      setSaveStatus('saved');
                      setTimeout(() => setSaveStatus(null), 3000);
                      showToast('Forfeit applied successfully!', 'success');
                    },
                    onError: () => {
                      setSaveStatus('error');
                      setTimeout(() => setSaveStatus(null), 3000);
                    }
                  });
                }}
              >
                Forfeit Team B (20-0)
              </button>
            </>
          )}

          <button
            className="k-btn text-xs border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20 flex items-center gap-1.5 cursor-pointer"
            onClick={handleDelete}
          >
            <Trash2 size={13} />
            Delete Match
          </button>
        </div>
      )}

      {isAuthenticated && (
        <MatchTimerControl fixtureId={fixture.id} defaultMinutes={fixture.duration_minutes || 10} />
      )}
    </div>
  );
}
