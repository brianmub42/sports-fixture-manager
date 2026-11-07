import React, { useState, useEffect, useMemo, useCallback } from 'react';
import axios from 'axios';
import { useMobileTheme } from '../../contexts/MobileThemeContext.jsx';
import { useMobileAuth } from '../../contexts/MobileAuthContext.jsx';
import { useMobileOfflineSync } from '../../hooks/useMobileOfflineSync.js';
import {
  initMobileDb,
  cacheEventData,
  getOfflineFixtures,
  getOfflineSports,
  saveFixtureResultOffline,
  overwriteLocalFixtureScore,
} from '../../services/mobileOfflineDb.js';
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
  hasRecordedMatchScore,
  formatTeamSideScore,
  formatMatchScoreSubline,
} from '../../../utils/sportScoringUtils.js';
import { Search, RefreshCw, Plus, Minus, AlertTriangle, CheckCircle2, Clock, ShieldAlert, Radio } from 'lucide-react';

const API_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:3000/api').replace(/\/+$/, '');

function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export default function MobileScorekeeperFixtures() {
  const { colors, isDark } = useMobileTheme();
  const { token, activeOrgSlug } = useMobileAuth();
  const { queueItems, loadQueueData } = useMobileOfflineSync();

  const [fixtures, setFixtures] = useState([]);
  const [sports, setSports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSport, setSelectedSport] = useState('All');

  // Scoring Modal
  const [selectedFixture, setSelectedFixture] = useState(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [scoreA, setScoreA] = useState(0);
  const [scoreB, setScoreB] = useState(0);
  const [tennisDetails, setTennisDetails] = useState(null);
  const [cricketDetails, setCricketDetails] = useState(null);
  const [submitMode, setSubmitMode] = useState('completed'); // 'live' | 'completed'
  const [submitting, setSubmitting] = useState(false);
  const [isCorrectionMode, setIsCorrectionMode] = useState(false);
  const [conflictData, setConflictData] = useState(null);

  const loadLocalData = useCallback(async () => {
    try {
      const offlineFixes = await getOfflineFixtures();
      setFixtures(offlineFixes);
      const offlineSports = await getOfflineSports();
      setSports(offlineSports);
    } catch (err) {
      console.error('[Fixtures] Error loading offline fixtures:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const fetchOnlineData = useCallback(async () => {
    if (!navigator.onLine) {
      await loadLocalData();
      return;
    }

    const headers = {
      'Content-Type': 'application/json',
      'X-Organization-Slug': activeOrgSlug
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    try {
      const [fixRes, teamsRes, sportsRes] = await Promise.all([
        axios.get(`${API_BASE}/fixtures`, { headers }),
        axios.get(`${API_BASE}/teams`, { headers }),
        axios.get(`${API_BASE}/sports`, { headers }),
      ]);

      await cacheEventData(fixRes.data, teamsRes.data, sportsRes.data);
      await loadLocalData();
    } catch (err) {
      console.warn('[Fixtures] Online fetch failed, falling back to offline cache:', err.message);
      await loadLocalData();
    }
  }, [activeOrgSlug, token, loadLocalData]);

  useEffect(() => {
    async function init() {
      await initMobileDb();
      await fetchOnlineData();
    }
    init();
  }, [fetchOnlineData]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchOnlineData();
  };

  const sportMap = useMemo(() => {
    const map = {};
    for (const s of sports) {
      if (s.id) map[s.id] = s;
      if (s.name) map[s.name] = s;
    }
    return map;
  }, [sports]);

  const modalSportObj = useMemo(() => {
    if (!selectedFixture) return null;
    return sportMap[selectedFixture.sport_id] || sportMap[selectedFixture.sport_name] || null;
  }, [selectedFixture, sportMap]);

  const modalSystem = useMemo(
    () => detectFixtureScoringSystem(selectedFixture, modalSportObj),
    [selectedFixture, modalSportObj]
  );

  const modalRules = useMemo(
    () => getFixtureScoringRules(selectedFixture, modalSportObj),
    [selectedFixture, modalSportObj]
  );

  // Open Score Entry Modal
  const openScoreModal = (fixture) => {
    const conflictItem = queueItems.find(
      (q) => q.fixture_id === fixture.id && q.status === 'conflict'
    );

    let parsedConflict = null;
    if (conflictItem?.conflict_reason) {
      try {
        parsedConflict = JSON.parse(conflictItem.conflict_reason);
      } catch {
        parsedConflict = { message: conflictItem.conflict_reason };
      }
    }

    const spObj = sportMap[fixture.sport_id] || sportMap[fixture.sport_name] || null;
    const system = detectFixtureScoringSystem(fixture, spObj);
    const rules = getFixtureScoringRules(fixture, spObj);

    setSelectedFixture(fixture);
    setConflictData(parsedConflict);
    setScoreA(fixture.score_a !== null && fixture.score_a !== undefined ? Number(fixture.score_a) : 0);
    setScoreB(fixture.score_b !== null && fixture.score_b !== undefined ? Number(fixture.score_b) : 0);

    if (system === 'sets_games') {
      setTennisDetails(createInitialTennisDetails(fixture, rules));
      setCricketDetails(null);
    } else if (system === 'cricket_runs') {
      setCricketDetails(createInitialCricketDetails(fixture, rules));
      setTennisDetails(null);
    } else {
      setTennisDetails(null);
      setCricketDetails(null);
    }

    const alreadyFinal = fixture.status === 'completed' || fixture.status === 'draw';
    setSubmitMode(fixture.status === 'live' ? 'live' : 'completed');
    setIsCorrectionMode(alreadyFinal && !conflictItem);
    setModalVisible(true);
  };

  // Tennis helpers
  const updateTennisSetGame = (setIdx, sideIdx, deltaOrVal, isDirect = false) => {
    setTennisDetails((prev) => {
      if (!prev) return prev;
      const sets = prev.sets.map((s) => [...s]);
      const cur = Number(sets[setIdx]?.[sideIdx]) || 0;
      const nextVal = isDirect ? Math.max(0, parseInt(deltaOrVal, 10) || 0) : Math.max(0, cur + deltaOrVal);
      sets[setIdx][sideIdx] = nextVal;
      return { ...prev, sets };
    });
  };

  const updateTennisTiebreak = (setIdx, loserPts) => {
    setTennisDetails((prev) => {
      if (!prev) return prev;
      const tiebreaks = prev.tiebreaks.map((t) => (Array.isArray(t) ? [...t] : ['', '']));
      const [gA, gB] = prev.sets[setIdx] || [0, 0];
      const val = loserPts === '' ? '' : Math.max(0, parseInt(loserPts, 10) || 0);
      const winPts = val === '' ? '' : Math.max(7, Number(val) + 2);
      tiebreaks[setIdx] = gA >= gB ? [winPts, val] : [val, winPts];
      return { ...prev, tiebreaks };
    });
  };

  // Cricket helpers
  const updateCricketField = (field, value) => {
    setCricketDetails((prev) => (prev ? { ...prev, [field]: value } : prev));
  };

  const updateCricketOversPart = (side, part, rawValue) => {
    setCricketDetails((prev) => {
      if (!prev) return prev;
      const key = side === 'A' ? 'overs_a' : 'overs_b';
      const parsed = parseOversValue(prev[key]);
      const nextOvers = part === 'overs' ? Math.max(0, parseInt(rawValue, 10) || 0) : parsed.overs;
      const nextBalls = part === 'balls' ? Math.min(5, Math.max(0, parseInt(rawValue, 10) || 0)) : parsed.balls;
      return {
        ...prev,
        [key]: formatOversParts(nextOvers, nextBalls)
      };
    });
  };

  // Submit Score Handler
  const handleSubmitScore = async () => {
    if (!selectedFixture) return;

    const isFinal = submitMode === 'completed';
    let sA = Number(scoreA) || 0;
    let sB = Number(scoreB) || 0;
    let targetStatus = submitMode;
    let scoreDetailsPayload = null;
    let winnerId = null;

    if (modalSystem === 'sets_games' && tennisDetails) {
      const totals = computeTennisTotals(tennisDetails, modalRules, isFinal);
      const rType = tennisDetails.result_type || 'normal';
      sA = totals.setsA;
      sB = totals.setsB;

      if (isFinal) {
        if (rType === 'walkover_a') {
          const setsToWin = Number(modalRules.sets_to_win) || 2;
          if (sA <= sB) sA = Math.max(setsToWin, sB + 1);
          winnerId = selectedFixture.team_a_id;
        } else if (rType === 'walkover_b') {
          const setsToWin = Number(modalRules.sets_to_win) || 2;
          if (sB <= sA) sB = Math.max(setsToWin, sA + 1);
          winnerId = selectedFixture.team_b_id;
        } else if (rType === 'retired_b') {
          winnerId = selectedFixture.team_a_id;
        } else if (rType === 'retired_a') {
          winnerId = selectedFixture.team_b_id;
        } else if (sA === 0 && sB === 0) {
          alert('Enter at least one completed set score before finalizing a Tennis match (or toggle Live Score).');
          return;
        } else if (sA === sB) {
          alert('Tennis matches cannot finish tied on sets. Enter the deciding set or select Walkover/Retired.');
          return;
        } else {
          winnerId = sA > sB ? selectedFixture.team_a_id : selectedFixture.team_b_id;
        }
        targetStatus = 'completed';
      }

      scoreDetailsPayload = {
        ...tennisDetails,
        system: 'sets_games',
        sets_a: sA,
        sets_b: sB,
        games_a: totals.gamesA,
        games_b: totals.gamesB,
        summary: totals.summary
      };
    } else if (modalSystem === 'cricket_runs' && cricketDetails) {
      sA = Math.max(0, Number(cricketDetails.runs_a) || 0);
      sB = Math.max(0, Number(cricketDetails.runs_b) || 0);
      const rType = cricketDetails.result_type || 'normal';
      const summary = computeCricketChaseSummary(
        cricketDetails,
        selectedFixture.team_a_code || selectedFixture.team_a_name,
        selectedFixture.team_b_code || selectedFixture.team_b_name,
        isFinal ? (sA === sB && rType === 'normal' ? 'draw' : 'completed') : 'live'
      );

      if (isFinal) {
        if (rType === 'no_result' || rType === 'abandoned') {
          targetStatus = 'draw';
          winnerId = null;
        } else if (rType === 'super_over_a' || rType === 'walkover_a') {
          targetStatus = 'completed';
          winnerId = selectedFixture.team_a_id;
        } else if (rType === 'super_over_b' || rType === 'walkover_b') {
          targetStatus = 'completed';
          winnerId = selectedFixture.team_b_id;
        } else if (sA === sB) {
          targetStatus = 'draw';
          winnerId = null;
        } else {
          targetStatus = 'completed';
          winnerId = sA > sB ? selectedFixture.team_a_id : selectedFixture.team_b_id;
        }
      }

      scoreDetailsPayload = {
        ...cricketDetails,
        system: 'cricket_runs',
        runs_a: sA,
        runs_b: sB,
        summary
      };
    } else {
      if (isNaN(sA) || isNaN(sB) || sA < 0 || sB < 0) {
        alert('Please enter valid positive scores.');
        return;
      }
      if (isFinal) {
        if (sA === sB) {
          targetStatus = 'draw';
          winnerId = null;
        } else {
          targetStatus = 'completed';
          winnerId = sA > sB ? selectedFixture.team_a_id : selectedFixture.team_b_id;
        }
      }
    }

    setSubmitting(true);
    const uuid = generateUUID();
    const fixtureId = selectedFixture.id;

    const headers = {
      'Content-Type': 'application/json',
      'X-Organization-Slug': activeOrgSlug
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const extraMeta = {
      status: targetStatus,
      score_details: scoreDetailsPayload,
      winner_id: winnerId,
      is_correction: isCorrectionMode
    };

    if (navigator.onLine) {
      try {
        const endpoint = isCorrectionMode
          ? `${API_BASE}/scores/${fixtureId}/correct`
          : `${API_BASE}/scores/${fixtureId}`;
        const method = isCorrectionMode ? 'post' : 'patch';

        const res = await axios[method](
          endpoint,
          {
            score_a: sA,
            score_b: sB,
            status: targetStatus,
            score_details: scoreDetailsPayload || undefined,
            winner_id: winnerId || undefined,
            requestId: uuid
          },
          { headers }
        );

        const savedFixture = res.data?.fixture;
        await overwriteLocalFixtureScore(fixtureId, savedFixture?.score_a ?? sA, savedFixture?.score_b ?? sB, {
          status: savedFixture?.status || targetStatus,
          score_details: savedFixture?.score_details ?? scoreDetailsPayload,
          winner_id: savedFixture?.winner_id ?? winnerId
        });
        await loadLocalData();
        setModalVisible(false);
      } catch (err) {
        if (err.response && err.response.status === 409) {
          const existing = err.response.data.existingResult || {};
          setConflictData(existing);
          setIsCorrectionMode(true);
          alert('Conflict Detected: Another official already recorded a result. Tap Confirm Correction to overwrite.');
        } else {
          console.warn('[Fixtures] Network error during submission. Saving offline...');
          await saveFixtureResultOffline(uuid, fixtureId, sA, sB, null, null, extraMeta);
          await loadLocalData();
          await loadQueueData();
          setModalVisible(false);
          alert('Saved to Offline Sync Queue. Will sync automatically when connection restores.');
        }
      } finally {
        setSubmitting(false);
      }
    } else {
      await saveFixtureResultOffline(uuid, fixtureId, sA, sB, null, null, extraMeta);
      await loadLocalData();
      await loadQueueData();
      setSubmitting(false);
      setModalVisible(false);
      alert('Saved Offline: Stored in Sync Queue for automatic upload.');
    }
  };

  // Filtered fixtures
  const filteredFixtures = useMemo(() => {
    return fixtures.filter((f) => {
      const matchesSport = selectedSport === 'All' || f.sport_name === selectedSport;
      const matchesSearch =
        !searchQuery.trim() ||
        f.team_a_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.team_b_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.team_a_code?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.team_b_code?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.round?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.venue_name?.toLowerCase().includes(searchQuery.toLowerCase());
      return matchesSport && matchesSearch;
    });
  }, [fixtures, selectedSport, searchQuery]);

  const tennisPreview = useMemo(() => {
    if (modalSystem !== 'sets_games' || !tennisDetails) return null;
    return computeTennisTotals(tennisDetails, modalRules, submitMode === 'completed');
  }, [modalSystem, tennisDetails, modalRules, submitMode]);

  const cricketPreviewNote = useMemo(() => {
    if (modalSystem !== 'cricket_runs' || !cricketDetails || !selectedFixture) return '';
    return computeCricketChaseSummary(
      cricketDetails,
      selectedFixture.team_a_code || selectedFixture.team_a_name,
      selectedFixture.team_b_code || selectedFixture.team_b_name,
      submitMode === 'completed' ? 'completed' : 'live'
    );
  }, [modalSystem, cricketDetails, selectedFixture, submitMode]);

  const activeCricketBattingSide = useMemo(() => {
    if (!cricketDetails) return 'A';
    const first = cricketDetails.batting_first || 'A';
    return Number(cricketDetails.current_innings) === 2 ? (first === 'A' ? 'B' : 'A') : first;
  }, [cricketDetails]);

  return (
    <div className="p-4 space-y-4">
      {/* Top Search & Refresh Bar */}
      <div className="flex items-center gap-2">
        <div
          className="flex-1 flex items-center gap-2 px-3 py-2 rounded-xl border"
          style={{
            backgroundColor: isDark ? '#1e293b' : '#ffffff',
            borderColor: colors.border
          }}
        >
          <Search size={15} className="text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search fixtures, teams, venues..."
            className="w-full text-xs font-medium bg-transparent focus:outline-none"
            style={{ color: colors.text }}
          />
        </div>
        <button
          onClick={handleRefresh}
          disabled={refreshing}
          className="p-2.5 rounded-xl border hover:opacity-80 transition-all cursor-pointer"
          style={{
            backgroundColor: isDark ? '#1e293b' : '#ffffff',
            borderColor: colors.border,
            color: colors.primary
          }}
          title="Refresh Fixtures"
        >
          <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Sport Category Filter Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        <button
          onClick={() => setSelectedSport('All')}
          className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 ${
            selectedSport === 'All'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          All Sports ({fixtures.length})
        </button>
        {sports.map((sp) => {
          const count = fixtures.filter(f => f.sport_name === sp.name).length;
          return (
            <button
              key={sp.id}
              onClick={() => setSelectedSport(sp.name)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 ${
                selectedSport === sp.name
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {sp.name} {count > 0 && `(${count})`}
            </button>
          );
        })}
      </div>

      {/* Fixtures List */}
      {loading ? (
        <div className="py-12 text-center text-xs font-bold text-slate-400 flex flex-col items-center gap-2">
          <div className="w-6 h-6 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
          <span>Loading tournament fixtures...</span>
        </div>
      ) : filteredFixtures.length === 0 ? (
        <div
          className="p-8 rounded-2xl border text-center my-6"
          style={{
            backgroundColor: isDark ? '#1e293b' : '#ffffff',
            borderColor: colors.border
          }}
        >
          <p className="text-sm font-bold" style={{ color: colors.text }}>No matches found</p>
          <p className="text-xs text-slate-400 mt-1">Try another sport category or search filter.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredFixtures.map((fix) => {
            const isCompleted = fix.status === 'completed' || fix.status === 'draw';
            const isLive = fix.status === 'live' || fix.status === 'in_progress';
            const hasConflict = queueItems.some(q => q.fixture_id === fix.id && q.status === 'conflict');
            const spObj = sportMap[fix.sport_id] || sportMap[fix.sport_name] || null;
            const hasScore = hasRecordedMatchScore(fix);
            const sideA = formatTeamSideScore(fix, 'A', spObj);
            const sideB = formatTeamSideScore(fix, 'B', spObj);
            const subline = formatMatchScoreSubline(fix, spObj);

            return (
              <div
                key={fix.id}
                className="p-4 rounded-2xl border shadow-sm transition-all relative overflow-hidden"
                style={{
                  backgroundColor: isDark ? '#1e293b' : '#ffffff',
                  borderColor: hasConflict ? '#ef4444' : colors.border
                }}
              >
                {hasConflict && (
                  <div className="mb-2 px-2 py-1 rounded-md bg-rose-500/10 border border-rose-500/30 text-rose-500 text-[10px] font-black uppercase flex items-center gap-1">
                    <ShieldAlert size={12} />
                    <span>Sync Conflict Pending Review</span>
                  </div>
                )}

                {/* Card Header: Round & Status */}
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-blue-500 dark:text-sky-400">
                      {fix.sport_name}
                    </span>
                    <span className="text-slate-400 text-xs">·</span>
                    <span className="text-xs font-semibold text-slate-400">
                      {fix.round}
                    </span>
                  </div>

                  <span
                    className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                      isLive
                        ? 'bg-rose-500 text-white animate-pulse'
                        : isCompleted
                        ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20'
                        : 'bg-slate-500/10 text-slate-400'
                    }`}
                  >
                    {fix.status}
                  </span>
                </div>

                {/* Matchup Teams & Scores */}
                <div className="grid grid-cols-12 items-center gap-2 py-2">
                  {/* Team A */}
                  <div className="col-span-4 flex items-center gap-2 min-w-0">
                    <div
                      className="w-3.5 h-3.5 rounded-full shrink-0 shadow-sm"
                      style={{ backgroundColor: fix.team_a_color || '#2563eb' }}
                    />
                    <div className="truncate">
                      <p className="text-sm font-black truncate" style={{ color: colors.text }}>
                        {fix.team_a_name}
                      </p>
                      <span className="text-[10px] font-bold text-slate-400 uppercase">
                        {fix.team_a_code}
                      </span>
                    </div>
                  </div>

                  {/* Score */}
                  <div className="col-span-4 text-center">
                    {hasScore ? (
                      <div>
                        <div className="font-mono font-black text-sm sm:text-base" style={{ color: colors.text }}>
                          {sideA.primary} <span className="text-slate-400">-</span> {sideB.primary}
                        </div>
                        {(sideA.secondary || sideB.secondary) && (
                          <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                            {sideA.secondary || '—'} · {sideB.secondary || '—'}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-400 text-xs font-bold">vs</span>
                    )}
                  </div>

                  {/* Team B */}
                  <div className="col-span-4 flex items-center justify-end gap-2 text-right min-w-0">
                    <div className="truncate">
                      <p className="text-sm font-black truncate" style={{ color: colors.text }}>
                        {fix.team_b_name}
                      </p>
                      <span className="text-[10px] font-bold text-slate-400 uppercase">
                        {fix.team_b_code}
                      </span>
                    </div>
                    <div
                      className="w-3.5 h-3.5 rounded-full shrink-0 shadow-sm"
                      style={{ backgroundColor: fix.team_b_color || '#dc2626' }}
                    />
                  </div>
                </div>

                {subline && (
                  <div className="text-center text-[11px] font-bold text-blue-500 dark:text-sky-400 bg-blue-500/5 rounded-lg py-1 px-2 mt-1">
                    {subline}
                  </div>
                )}

                {/* Venue & Action Button */}
                <div className="flex items-center justify-between border-t pt-3 mt-2" style={{ borderColor: isDark ? '#334155' : '#f1f5f9' }}>
                  <div className="flex items-center gap-1 text-xs text-slate-400">
                    <Clock size={12} />
                    <span>{fix.venue_name}</span>
                  </div>

                  <button
                    onClick={() => openScoreModal(fix)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                      hasConflict
                        ? 'bg-rose-600 hover:bg-rose-500 text-white shadow'
                        : isCompleted
                        ? 'bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                        : 'bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-500/20'
                    }`}
                  >
                    {hasConflict ? 'Resolve Conflict' : isCompleted ? 'Edit Score' : isLive ? 'Update Live' : 'Record Score'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Score Entry / Sport-Adaptive Modal */}
      {modalVisible && selectedFixture && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-2 sm:p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
          <div
            className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-3xl p-5 shadow-2xl border flex flex-col space-y-4 animate-scaleUp"
            style={{
              backgroundColor: isDark ? '#1e293b' : '#ffffff',
              borderColor: isDark ? '#334155' : '#e2e8f0',
              color: colors.text
            }}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: isDark ? '#334155' : '#f1f5f9' }}>
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-blue-500">
                  {selectedFixture.sport_name} · {selectedFixture.round}
                </span>
                <h3 className="text-base font-black mt-0.5">
                  {modalSystem === 'sets_games'
                    ? '🎾 Tennis Set Scorecard'
                    : modalSystem === 'cricket_runs'
                    ? '🏏 Cricket Match Scorecard'
                    : isCorrectionMode
                    ? 'Correct Official Score'
                    : 'Submit Match Result'}
                </h3>
              </div>
              <button
                onClick={() => setModalVisible(false)}
                className="text-slate-400 hover:text-slate-200 text-sm font-bold cursor-pointer p-1"
              >
                ✕
              </button>
            </div>

            {/* Live vs Final Toggle */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900/70">
              <button
                type="button"
                onClick={() => setSubmitMode('live')}
                className={`py-1.5 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  submitMode === 'live'
                    ? 'bg-rose-600 text-white shadow'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Radio size={12} />
                <span>Live In-Play</span>
              </button>
              <button
                type="button"
                onClick={() => setSubmitMode('completed')}
                className={`py-1.5 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  submitMode === 'completed'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <CheckCircle2 size={12} />
                <span>Final Result</span>
              </button>
            </div>

            {/* Conflict Warning */}
            {conflictData && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-black">
                  <AlertTriangle size={14} />
                  <span>Conflict with Server Record:</span>
                </div>
                <p className="text-[11px] opacity-90">
                  Server has recorded: <strong>{conflictData.score_a} - {conflictData.score_b}</strong> submitted by {conflictData.submittedBy || 'Official'}.
                </p>
              </div>
            )}

            {/* ==============================================================
                1. TENNIS / SETS & GAMES MOBILE SCOREPAD
               ============================================================== */}
            {modalSystem === 'sets_games' && tennisDetails && (
              <div className="space-y-3">
                {/* Sets Won Summary */}
                <div
                  className="p-3 rounded-2xl border flex items-center justify-between"
                  style={{
                    backgroundColor: isDark ? '#0f172a' : '#f8fafc',
                    borderColor: isDark ? '#334155' : '#e2e8f0'
                  }}
                >
                  <div className="text-left">
                    <div className="text-[10px] font-bold uppercase text-slate-400">{selectedFixture.team_a_code}</div>
                    <div className="text-xs font-black truncate max-w-[110px]">{selectedFixture.team_a_name}</div>
                  </div>
                  <div className="text-center">
                    <div className="text-xl font-mono font-black text-emerald-500">
                      {tennisPreview?.setsA ?? 0} - {tennisPreview?.setsB ?? 0}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {tennisPreview?.summary || 'Sets Won'}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-bold uppercase text-slate-400">{selectedFixture.team_b_code}</div>
                    <div className="text-xs font-black truncate max-w-[110px]">{selectedFixture.team_b_name}</div>
                  </div>
                </div>

                {/* Live Court Point Tracker (when Live In-Play) */}
                {submitMode === 'live' && (
                  <div
                    className="p-3 rounded-2xl border space-y-2"
                    style={{
                      backgroundColor: isDark ? '#0f172a' : '#f8fafc',
                      borderColor: isDark ? '#334155' : '#e2e8f0'
                    }}
                  >
                    <div className="flex items-center justify-between text-[10px] font-black uppercase text-slate-400">
                      <span>Current Game (0-15-30-40-AD)</span>
                      <button
                        type="button"
                        onClick={() =>
                          setTennisDetails((prev) => ({
                            ...prev,
                            serving: prev.serving === 'A' ? 'B' : 'A'
                          }))
                        }
                        className="text-emerald-500 underline cursor-pointer"
                      >
                        🎾 Serving: {tennisDetails.serving === 'A' ? selectedFixture.team_a_code : selectedFixture.team_b_code}
                      </button>
                    </div>
                    <div className="grid grid-cols-3 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTennisDetails((prev) => advanceTennisPoint(prev, 'A', modalRules))}
                        className="py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black cursor-pointer"
                      >
                        + Pt {selectedFixture.team_a_code}
                      </button>
                      <div className="text-center font-mono font-black text-base">
                        {tennisDetails.current_game?.a || '0'} : {tennisDetails.current_game?.b || '0'}
                      </div>
                      <button
                        type="button"
                        onClick={() => setTennisDetails((prev) => advanceTennisPoint(prev, 'B', modalRules))}
                        className="py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black cursor-pointer"
                      >
                        + Pt {selectedFixture.team_b_code}
                      </button>
                    </div>
                  </div>
                )}

                {/* Set-by-Set Rows */}
                <div className="space-y-2">
                  {tennisDetails.sets.map((pair, idx) => {
                    const gA = Number(pair[0]) || 0;
                    const gB = Number(pair[1]) || 0;
                    const targetGames = Number(modalRules.games_per_set) || 6;
                    const showTiebreak = Math.abs(gA - gB) === 1 && Math.max(gA, gB) >= targetGames;
                    const tb = tennisDetails.tiebreaks?.[idx] || ['', ''];
                    const tbLoserVal = gA > gB ? (tb[1] ?? '') : (tb[0] ?? '');

                    return (
                      <div
                        key={idx}
                        className="p-2.5 rounded-2xl border space-y-2"
                        style={{
                          backgroundColor: isDark ? '#0f172a' : '#f8fafc',
                          borderColor: isDark ? '#334155' : '#e2e8f0'
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-black uppercase text-slate-400 w-12">
                            Set {idx + 1}
                          </span>

                          {/* Team A Games */}
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateTennisSetGame(idx, 0, -1)}
                              className="w-7 h-7 rounded-lg bg-slate-200 dark:bg-slate-800 flex items-center justify-center font-bold cursor-pointer"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              min="0"
                              value={gA}
                              onChange={(e) => updateTennisSetGame(idx, 0, e.target.value, true)}
                              className="w-10 h-7 text-center font-mono font-black text-sm rounded-lg border bg-transparent"
                              style={{ borderColor: colors.border, color: colors.text }}
                            />
                            <button
                              type="button"
                              onClick={() => updateTennisSetGame(idx, 0, 1)}
                              className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold cursor-pointer"
                            >
                              +
                            </button>
                          </div>

                          <span className="text-xs font-bold text-slate-400">:</span>

                          {/* Team B Games */}
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateTennisSetGame(idx, 1, -1)}
                              className="w-7 h-7 rounded-lg bg-slate-200 dark:bg-slate-800 flex items-center justify-center font-bold cursor-pointer"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              min="0"
                              value={gB}
                              onChange={(e) => updateTennisSetGame(idx, 1, e.target.value, true)}
                              className="w-10 h-7 text-center font-mono font-black text-sm rounded-lg border bg-transparent"
                              style={{ borderColor: colors.border, color: colors.text }}
                            />
                            <button
                              type="button"
                              onClick={() => updateTennisSetGame(idx, 1, 1)}
                              className="w-7 h-7 rounded-lg bg-rose-600 text-white flex items-center justify-center font-bold cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </div>

                        {showTiebreak && (
                          <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-700/30">
                            <span className="text-[10px] font-bold text-amber-500">Tiebreak loser pts:</span>
                            <input
                              type="number"
                              min="0"
                              placeholder="4"
                              value={tbLoserVal}
                              onChange={(e) => updateTennisTiebreak(idx, e.target.value)}
                              className="w-14 h-6 text-center font-mono text-xs font-bold rounded border bg-transparent"
                              style={{ borderColor: colors.border, color: colors.text }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {tennisDetails.sets.length < 5 && (
                    <button
                      type="button"
                      onClick={() =>
                        setTennisDetails((prev) => ({
                          ...prev,
                          sets: [...prev.sets, [0, 0]],
                          tiebreaks: [...prev.tiebreaks, ['', '']]
                        }))
                      }
                      className="w-full py-1.5 rounded-xl border border-dashed text-[11px] font-bold text-slate-400 hover:text-blue-500 cursor-pointer"
                      style={{ borderColor: colors.border }}
                    >
                      + Add Set {tennisDetails.sets.length + 1} (Best of 5)
                    </button>
                  )}
                </div>

                {/* Tennis Match Outcome */}
                <div>
                  <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
                    Match Outcome
                  </label>
                  <select
                    value={tennisDetails.result_type || 'normal'}
                    onChange={(e) => setTennisDetails((prev) => ({ ...prev, result_type: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border text-xs font-bold bg-transparent"
                    style={{ borderColor: colors.border, color: colors.text }}
                  >
                    <option value="normal" className="bg-slate-900 text-white">Completed Normally</option>
                    <option value="walkover_a" className="bg-slate-900 text-white">{selectedFixture.team_a_name} Won by Walkover</option>
                    <option value="walkover_b" className="bg-slate-900 text-white">{selectedFixture.team_b_name} Won by Walkover</option>
                    <option value="retired_b" className="bg-slate-900 text-white">{selectedFixture.team_b_name} Retired ({selectedFixture.team_a_code} Wins)</option>
                    <option value="retired_a" className="bg-slate-900 text-white">{selectedFixture.team_a_name} Retired ({selectedFixture.team_b_code} Wins)</option>
                  </select>
                </div>
              </div>
            )}

            {/* ==============================================================
                2. CRICKET (RUNS / WICKETS / OVERS / NRR) MOBILE SCOREPAD
               ============================================================== */}
            {modalSystem === 'cricket_runs' && cricketDetails && (
              <div className="space-y-3">
                {/* Batting First & Active Innings Selector */}
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div
                    className="p-2 rounded-xl border"
                    style={{ backgroundColor: isDark ? '#0f172a' : '#f8fafc', borderColor: colors.border }}
                  >
                    <span className="block text-[9px] font-black uppercase text-slate-400 mb-1">Batted 1st</span>
                    <div className="grid grid-cols-2 gap-1">
                      {['A', 'B'].map((side) => (
                        <button
                          key={side}
                          type="button"
                          onClick={() => updateCricketField('batting_first', side)}
                          className={`py-1 rounded-lg font-black text-[11px] cursor-pointer ${
                            cricketDetails.batting_first === side
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                          }`}
                        >
                          {side === 'A' ? selectedFixture.team_a_code : selectedFixture.team_b_code}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div
                    className="p-2 rounded-xl border"
                    style={{ backgroundColor: isDark ? '#0f172a' : '#f8fafc', borderColor: colors.border }}
                  >
                    <span className="block text-[9px] font-black uppercase text-slate-400 mb-1">Active Innings</span>
                    <div className="grid grid-cols-2 gap-1">
                      {[1, 2].map((inn) => (
                        <button
                          key={inn}
                          type="button"
                          onClick={() => updateCricketField('current_innings', inn)}
                          className={`py-1 rounded-lg font-black text-[11px] cursor-pointer ${
                            Number(cricketDetails.current_innings) === inn
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                          }`}
                        >
                          {inn === 1 ? '1st Inn' : '2nd Inn'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 1-Tap Ball Delivery Pad */}
                <div
                  className="p-2.5 rounded-2xl border space-y-1.5"
                  style={{ backgroundColor: isDark ? '#0f172a' : '#f8fafc', borderColor: colors.border }}
                >
                  <div className="flex items-center justify-between text-[10px] font-black uppercase text-slate-400">
                    <span>
                      Quick Ball Tap ({activeCricketBattingSide === 'A' ? selectedFixture.team_a_code : selectedFixture.team_b_code} Batting)
                    </span>
                    <span className="text-emerald-500">Quota: {cricketDetails.max_overs} ov</span>
                  </div>
                  <div className="grid grid-cols-8 gap-1">
                    {['0', '1', '2', '4', '6', 'WD', 'NB', 'W'].map((ball) => (
                      <button
                        key={ball}
                        type="button"
                        onClick={() => setCricketDetails((prev) => applyCricketDelivery(prev, activeCricketBattingSide, ball))}
                        className={`py-1.5 rounded-lg text-[11px] font-black cursor-pointer transition-all ${
                          ball === 'W'
                            ? 'bg-rose-600 text-white'
                            : ball === '4' || ball === '6'
                            ? 'bg-emerald-600 text-white'
                            : ball === 'WD' || ball === 'NB'
                            ? 'bg-amber-500/20 text-amber-500 border border-amber-500/30'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {ball}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Team A & Team B Innings Cards */}
                {['A', 'B'].map((side) => {
                  const isA = side === 'A';
                  const teamName = isA ? selectedFixture.team_a_name : selectedFixture.team_b_name;
                  const teamColor = isA ? (selectedFixture.team_a_color || '#2563eb') : (selectedFixture.team_b_color || '#dc2626');
                  const runs = isA ? cricketDetails.runs_a : cricketDetails.runs_b;
                  const wickets = isA ? cricketDetails.wickets_a : cricketDetails.wickets_b;
                  const oversParsed = parseOversValue(isA ? cricketDetails.overs_a : cricketDetails.overs_b);
                  const allOut = isA ? cricketDetails.all_out_a : cricketDetails.all_out_b;
                  const maxWickets = Number(cricketDetails.max_wickets) || 10;

                  return (
                    <div
                      key={side}
                      className="p-3 rounded-2xl border space-y-2"
                      style={{
                        backgroundColor: isDark ? '#0f172a' : '#f8fafc',
                        borderColor: isDark ? '#334155' : '#e2e8f0'
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: teamColor }} />
                          <span className="text-xs font-black">{teamName}</span>
                        </div>
                        <span className="font-mono text-xs font-black text-emerald-500">
                          {runs}/{wickets} ({oversParsed.display} ov)
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        {/* Runs */}
                        <div>
                          <label className="block text-[9px] font-bold uppercase text-slate-400 mb-0.5">Runs</label>
                          <input
                            type="number"
                            min="0"
                            value={runs}
                            onChange={(e) =>
                              updateCricketField(isA ? 'runs_a' : 'runs_b', Math.max(0, parseInt(e.target.value, 10) || 0))
                            }
                            className="w-full h-8 px-2 text-center font-mono font-black text-sm rounded-lg border bg-transparent"
                            style={{ borderColor: colors.border, color: colors.text }}
                          />
                        </div>

                        {/* Wickets */}
                        <div>
                          <label className="block text-[9px] font-bold uppercase text-slate-400 mb-0.5">Wkts (/{maxWickets})</label>
                          <input
                            type="number"
                            min="0"
                            max={maxWickets}
                            value={wickets}
                            onChange={(e) => {
                              const w = Math.min(maxWickets, Math.max(0, parseInt(e.target.value, 10) || 0));
                              setCricketDetails((prev) => ({
                                ...prev,
                                [isA ? 'wickets_a' : 'wickets_b']: w,
                                [isA ? 'all_out_a' : 'all_out_b']: w >= maxWickets ? true : prev[isA ? 'all_out_a' : 'all_out_b']
                              }));
                            }}
                            className="w-full h-8 px-2 text-center font-mono font-black text-sm rounded-lg border bg-transparent"
                            style={{ borderColor: colors.border, color: colors.text }}
                          />
                        </div>

                        {/* Overs.Balls */}
                        <div>
                          <label className="block text-[9px] font-bold uppercase text-slate-400 mb-0.5">Overs . Balls</label>
                          <div className="flex items-center gap-0.5">
                            <input
                              type="number"
                              min="0"
                              max={cricketDetails.max_overs || 50}
                              value={oversParsed.overs}
                              onChange={(e) => updateCricketOversPart(side, 'overs', e.target.value)}
                              className="w-full h-8 text-center font-mono font-black text-sm rounded-lg border bg-transparent"
                              style={{ borderColor: colors.border, color: colors.text }}
                            />
                            <span className="font-black text-slate-400">.</span>
                            <input
                              type="number"
                              min="0"
                              max="5"
                              value={oversParsed.balls}
                              onChange={(e) => updateCricketOversPart(side, 'balls', e.target.value)}
                              className="w-10 h-8 text-center font-mono font-black text-sm rounded-lg border bg-transparent"
                              style={{ borderColor: colors.border, color: colors.text }}
                            />
                          </div>
                        </div>
                      </div>

                      <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-400 cursor-pointer pt-0.5">
                        <input
                          type="checkbox"
                          checked={Boolean(allOut)}
                          onChange={(e) => updateCricketField(isA ? 'all_out_a' : 'all_out_b', e.target.checked)}
                          className="rounded"
                        />
                        <span>All Out (counts full {cricketDetails.max_overs} overs for ICC NRR)</span>
                      </label>
                    </div>
                  );
                })}

                {cricketPreviewNote && (
                  <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 text-xs font-black text-center">
                    {cricketPreviewNote}
                  </div>
                )}

                {/* Cricket Match Outcome */}
                <div>
                  <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
                    Result Type
                  </label>
                  <select
                    value={cricketDetails.result_type || 'normal'}
                    onChange={(e) => updateCricketField('result_type', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border text-xs font-bold bg-transparent"
                    style={{ borderColor: colors.border, color: colors.text }}
                  >
                    <option value="normal" className="bg-slate-900 text-white">Normal Result / Tie</option>
                    <option value="super_over_a" className="bg-slate-900 text-white">Tied — {selectedFixture.team_a_name} Won Super Over</option>
                    <option value="super_over_b" className="bg-slate-900 text-white">Tied — {selectedFixture.team_b_name} Won Super Over</option>
                    <option value="no_result" className="bg-slate-900 text-white">No Result / Rain Abandoned (Split Pts)</option>
                  </select>
                </div>
              </div>
            )}

            {/* ==============================================================
                3. STANDARD / RUGBY BONUS MOBILE SCOREPAD
               ============================================================== */}
            {modalSystem !== 'sets_games' && modalSystem !== 'cricket_runs' && (
              <>
                {/* Team A Stepper */}
                <div
                  className="p-3 rounded-2xl border"
                  style={{
                    backgroundColor: isDark ? '#0f172a' : '#f8fafc',
                    borderColor: isDark ? '#334155' : '#e2e8f0'
                  }}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <div
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: selectedFixture.team_a_color || '#2563eb' }}
                      />
                      <span className="text-sm font-black">{selectedFixture.team_a_name}</span>
                    </div>
                    <span className="text-xs font-bold text-slate-400">Team A</span>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setScoreA(Math.max(0, scoreA - 1))}
                        className="w-9 h-9 rounded-xl bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
                      >
                        <Minus size={15} />
                      </button>
                      <input
                        type="number"
                        min="0"
                        value={scoreA}
                        onChange={(e) => setScoreA(Math.max(0, parseInt(e.target.value, 10) || 0))}
                        className="w-16 h-9 text-center text-lg font-mono font-black rounded-xl border bg-transparent focus:outline-none focus:ring-2 focus:ring-blue-500"
                        style={{ borderColor: colors.border, color: colors.text }}
                      />
                      <button
                        type="button"
                        onClick={() => setScoreA(scoreA + 1)}
                        className="w-9 h-9 rounded-xl bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center font-bold cursor-pointer shadow-sm"
                      >
                        <Plus size={15} />
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      {(modalSystem === 'bonus_points' ? [3, 5, 7] : [2, 3]).map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setScoreA(scoreA + num)}
                          className="px-2 py-1 rounded-lg text-xs font-bold bg-slate-200 dark:bg-slate-800 hover:bg-blue-500/20 text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          +{num}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Team B Stepper */}
                <div
                  className="p-3 rounded-2xl border"
                  style={{
                    backgroundColor: isDark ? '#0f172a' : '#f8fafc',
                    borderColor: isDark ? '#334155' : '#e2e8f0'
                  }}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <div
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: selectedFixture.team_b_color || '#dc2626' }}
                      />
                      <span className="text-sm font-black">{selectedFixture.team_b_name}</span>
                    </div>
                    <span className="text-xs font-bold text-slate-400">Team B</span>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setScoreB(Math.max(0, scoreB - 1))}
                        className="w-9 h-9 rounded-xl bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
                      >
                        <Minus size={15} />
                      </button>
                      <input
                        type="number"
                        min="0"
                        value={scoreB}
                        onChange={(e) => setScoreB(Math.max(0, parseInt(e.target.value, 10) || 0))}
                        className="w-16 h-9 text-center text-lg font-mono font-black rounded-xl border bg-transparent focus:outline-none focus:ring-2 focus:ring-blue-500"
                        style={{ borderColor: colors.border, color: colors.text }}
                      />
                      <button
                        type="button"
                        onClick={() => setScoreB(scoreB + 1)}
                        className="w-9 h-9 rounded-xl bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center font-bold cursor-pointer shadow-sm"
                      >
                        <Plus size={15} />
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      {(modalSystem === 'bonus_points' ? [3, 5, 7] : [2, 3]).map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setScoreB(scoreB + num)}
                          className="px-2 py-1 rounded-lg text-xs font-bold bg-slate-200 dark:bg-slate-800 hover:bg-blue-500/20 text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          +{num}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* Actions */}
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setModalVisible(false)}
                className="flex-1 py-2.5 rounded-xl border text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition-all cursor-pointer"
                style={{ borderColor: colors.border }}
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={handleSubmitScore}
                className={`flex-1 py-2.5 rounded-xl text-white text-xs font-black shadow-lg transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5 ${
                  submitMode === 'live'
                    ? 'bg-rose-600 hover:bg-rose-500 shadow-rose-500/20'
                    : 'bg-blue-600 hover:bg-blue-500 shadow-blue-500/20'
                }`}
              >
                {submitting ? (
                  <div className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                ) : (
                  <>
                    <CheckCircle2 size={14} />
                    <span>
                      {isCorrectionMode
                        ? 'Confirm Correction'
                        : submitMode === 'live'
                        ? 'Broadcast Live Score'
                        : 'Submit Final Result'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
