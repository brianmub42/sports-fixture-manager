import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { seasonsApi, supportApi } from '../api.js';
import { downloadSeasonWrapUpPdf, downloadOfficialReceiptPdf } from '../utils/bursarAndSeasonPdf.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useToast } from '../contexts/ToastContext.jsx';
import {
  Archive, Trophy, Award, RefreshCw, Plus, Trash2, Lock, Unlock,
  Calendar, CheckCircle2, Sparkles, History, Eye, X, Medal, ShieldAlert,
  FileDown, Layers, Receipt
} from 'lucide-react';

export default function SeasonsPage() {
  const { isAdmin, user } = useAuth();
  const canManage = isAdmin || user?.role === 'superadmin';
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState('current'); // 'current' | 'archives' | 'records'
  const [selectedArchiveId, setSelectedArchiveId] = useState(null);
  const [showRolloverModal, setShowRolloverModal] = useState(false);
  const [showAddRecordModal, setShowAddRecordModal] = useState(false);
  const [includeBrokenRecords, setIncludeBrokenRecords] = useState(false);
  const [recordSportFilter, setRecordSportFilter] = useState('all');

  // Rollover form state
  const nextYear = new Date().getFullYear() + 1;
  const [rolloverForm, setRolloverForm] = useState({
    new_season_name: `Term 1 ${nextYear}`,
    new_year: nextYear,
    new_term: 'Term 1',
    new_event_title: `Inter-House Championship ${nextYear}`,
    extract_records: true,
    record_champion: true,
    notes: ''
  });

  // Add Record form state
  const [recordForm, setRecordForm] = useState({
    sport_name: 'Athletics',
    event_name: '',
    category: 'Open',
    record_type: 'time',
    record_value: '',
    numeric_value: '',
    holder_name: '',
    team_name: '',
    team_code: '',
    achieved_at: new Date().toISOString().slice(0, 10),
    notes: ''
  });

  const { data: seasonsData, isLoading: loadingSeasons } = useQuery({
    queryKey: ['workspace_seasons'],
    queryFn: () => seasonsApi.getAll().then((r) => r.data)
  });

  const { data: records = [], isLoading: loadingRecords } = useQuery({
    queryKey: ['workspace_school_records', includeBrokenRecords, recordSportFilter],
    queryFn: () =>
      seasonsApi
        .getRecords({
          includeBroken: includeBrokenRecords ? 'true' : 'false',
          sport: recordSportFilter
        })
        .then((r) => r.data)
  });

  const { data: archiveDetail, isLoading: loadingArchiveDetail } = useQuery({
    queryKey: ['workspace_season_detail', selectedArchiveId],
    queryFn: () => seasonsApi.getById(selectedArchiveId).then((r) => r.data),
    enabled: Boolean(selectedArchiveId)
  });

  const { data: blueprints = [] } = useQuery({
    queryKey: ['school_blueprints'],
    queryFn: () => supportApi.getBlueprints().then((r) => r.data)
  });

  const { data: receipts = [] } = useQuery({
    queryKey: ['workspace_receipts'],
    queryFn: () => supportApi.getReceipts().then((r) => r.data),
    enabled: canManage
  });

  const applyBlueprintMutation = useMutation({
    mutationFn: (blueprintId) => supportApi.applyBlueprint(blueprintId).then((r) => r.data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['sports'] });
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      queryClient.invalidateQueries({ queryKey: ['workspace_seasons'] });
      showToast(res.message || 'Blueprint applied!', 'success');
    },
    onError: (err) => showToast(err.response?.data?.error || 'Failed to apply blueprint', 'error')
  });

  const rolloverMutation = useMutation({
    mutationFn: (payload) => seasonsApi.rollover(payload).then((r) => r.data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['workspace_seasons'] });
      queryClient.invalidateQueries({ queryKey: ['workspace_school_records'] });
      queryClient.invalidateQueries({ queryKey: ['fixtures'] });
      queryClient.invalidateQueries({ queryKey: ['standings'] });
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      showToast(res.message || 'Season rolled over successfully!', 'success');
      setShowRolloverModal(false);
    },
    onError: (err) => {
      showToast(err.response?.data?.error || 'Failed to roll over season', 'error');
    }
  });

  const archiveModeMutation = useMutation({
    mutationFn: (enabled) => seasonsApi.setArchiveMode(enabled).then((r) => r.data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['workspace_seasons'] });
      showToast(res.message, 'success');
    },
    onError: (err) => {
      showToast(err.response?.data?.error || 'Failed to toggle archive mode', 'error');
    }
  });

  const syncRecordsMutation = useMutation({
    mutationFn: () => seasonsApi.syncRecords().then((r) => r.data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['workspace_school_records'] });
      showToast(res.message || 'School records synced!', 'success');
    },
    onError: (err) => {
      showToast(err.response?.data?.error || 'Failed to sync records', 'error');
    }
  });

  const addRecordMutation = useMutation({
    mutationFn: (payload) => seasonsApi.createRecord(payload).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace_school_records'] });
      showToast('School record saved!', 'success');
      setShowAddRecordModal(false);
      setRecordForm({
        sport_name: 'Athletics',
        event_name: '',
        category: 'Open',
        record_type: 'time',
        record_value: '',
        numeric_value: '',
        holder_name: '',
        team_name: '',
        team_code: '',
        achieved_at: new Date().toISOString().slice(0, 10),
        notes: ''
      });
    },
    onError: (err) => {
      showToast(err.response?.data?.error || 'Failed to save record', 'error');
    }
  });

  const deleteRecordMutation = useMutation({
    mutationFn: (id) => seasonsApi.deleteRecord(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace_school_records'] });
      showToast('Record removed', 'success');
    }
  });

  const currentSeason = seasonsData?.current_season;
  const liveSnapshot = seasonsData?.live_snapshot;
  const archivedSeasons = (seasonsData?.seasons || []).filter((s) => s.status === 'archived');
  const isArchiveMode = Boolean(seasonsData?.archive_mode);

  const uniqueSports = ['all', ...Array.from(new Set(records.map((r) => r.sport_name).filter(Boolean)))];

  if (loadingSeasons) {
    return (
      <div className="flex items-center justify-center py-20 text-gray-500 dark:text-gray-400">
        <RefreshCw className="w-6 h-6 animate-spin mr-2" /> Loading seasons &amp; school records...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-6 shadow-xl border border-indigo-500/20">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-indigo-300 text-xs font-bold uppercase tracking-wider mb-1">
              <History className="w-4 h-4" />
              <span>Season Lifecycle &amp; Hall of Fame</span>
            </div>
            <h2 className="text-2xl font-black tracking-tight">
              {currentSeason?.name || 'Current Season'}
            </h2>
            <p className="text-sm text-slate-300 mt-1">
              Archive completed seasons, roll over teams &amp; venues to a new term, and preserve all-time school records.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() =>
                downloadSeasonWrapUpPdf({
                  schoolName: seasonsData?.school_name || 'School',
                  seasonName: currentSeason?.name || 'Current Season',
                  snapshot: liveSnapshot,
                  records
                })
              }
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-indigo-500/25 hover:bg-indigo-500/40 border border-indigo-400/40 text-indigo-100 transition-all cursor-pointer"
            >
              <FileDown className="w-4 h-4" />
              <span>Season Wrap-Up PDF</span>
            </button>

            {canManage && (
              <>
                <button
                  onClick={() => archiveModeMutation.mutate(!isArchiveMode)}
                  disabled={archiveModeMutation.isPending}
                  className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                    isArchiveMode
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 hover:bg-amber-500/30'
                      : 'bg-white/10 border-white/20 text-white hover:bg-white/20'
                  }`}
                >
                  {isArchiveMode ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                  <span>{isArchiveMode ? 'Exit Off-Season Mode' : 'Off-Season Read-Only'}</span>
                </button>

                <button
                  onClick={() => setShowRolloverModal(true)}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-white shadow-lg shadow-emerald-600/30 transition-all cursor-pointer"
                >
                  <Archive className="w-4 h-4" />
                  <span>Archive &amp; Start New Season</span>
                </button>
              </>
            )}
          </div>
        </div>

        {isArchiveMode && (
          <div className="mt-4 flex items-center gap-2.5 bg-amber-500/15 border border-amber-400/30 text-amber-100 rounded-xl px-4 py-2.5 text-xs">
            <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              <strong>Off-Season Archive Mode is active.</strong> Spectators and staff can browse all results and records, while score and fixture edits are safely locked until next term.
            </span>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-gray-200 dark:border-gray-800 pb-1 overflow-x-auto">
        {[
          { id: 'current', label: 'Current Season', icon: Calendar },
          { id: 'archives', label: `Archived Seasons (${archivedSeasons.length})`, icon: Archive },
          { id: 'records', label: `School Records & Hall of Fame (${records.filter((r) => r.is_active).length})`, icon: Award },
          ...(canManage ? [{ id: 'setup', label: 'Blueprints & Receipts', icon: Layers }] : [])
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-bold rounded-t-xl border-b-2 transition-all cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 bg-indigo-50/60 dark:bg-indigo-950/30'
                  : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: CURRENT SEASON */}
      {activeTab === 'current' && (
        <div className="space-y-5">
          {/* Quick KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
              <div className="text-xs text-gray-500 dark:text-gray-400 font-semibold">Fixtures Completed</div>
              <div className="text-2xl font-black text-gray-900 dark:text-white mt-1">
                {liveSnapshot?.counts?.completed_fixtures || 0}
                <span className="text-sm font-semibold text-gray-400"> / {liveSnapshot?.counts?.total_fixtures || 0}</span>
              </div>
            </div>
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
              <div className="text-xs text-gray-500 dark:text-gray-400 font-semibold">Athletics Events</div>
              <div className="text-2xl font-black text-gray-900 dark:text-white mt-1">
                {liveSnapshot?.counts?.completed_athletics_events || 0}
                <span className="text-sm font-semibold text-gray-400"> / {liveSnapshot?.counts?.total_athletics_events || 0}</span>
              </div>
            </div>
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
              <div className="text-xs text-gray-500 dark:text-gray-400 font-semibold">Houses / Teams</div>
              <div className="text-2xl font-black text-gray-900 dark:text-white mt-1">
                {liveSnapshot?.counts?.teams_count || 0}
              </div>
            </div>
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
              <div className="text-xs text-gray-500 dark:text-gray-400 font-semibold">Current Leader</div>
              <div className="text-lg font-black text-indigo-600 dark:text-indigo-400 mt-1 truncate">
                {liveSnapshot?.champion ? liveSnapshot.champion.name : 'TBD'}
              </div>
              {liveSnapshot?.champion && (
                <div className="text-[11px] text-gray-500">{liveSnapshot.champion.total_points} pts</div>
              )}
            </div>
          </div>

          {/* Live Season Standings Preview */}
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black text-gray-900 dark:text-white">Season Championship Snapshot</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  This standings summary will be permanently frozen when you archive the season.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                Active Season
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-800/50 text-xs uppercase text-gray-500 dark:text-gray-400">
                  <tr>
                    <th className="px-4 py-3 text-left">#</th>
                    <th className="px-4 py-3 text-left">House / Team</th>
                    <th className="px-4 py-3 text-center">Played</th>
                    <th className="px-4 py-3 text-center">W-D-L</th>
                    <th className="px-4 py-3 text-center">Medals (G/S/B)</th>
                    <th className="px-4 py-3 text-right">Total Pts</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {(liveSnapshot?.overall_standings || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-gray-400 text-xs">
                        No teams or completed results recorded yet for this season.
                      </td>
                    </tr>
                  ) : (
                    liveSnapshot.overall_standings.map((team, idx) => (
                      <tr key={team.team_id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                        <td className="px-4 py-3 font-black text-gray-500">{idx + 1}</td>
                        <td className="px-4 py-3 font-bold text-gray-900 dark:text-white flex items-center gap-2">
                          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: team.color || '#3b82f6' }} />
                          <span>{team.name}</span>
                          <span className="text-[11px] text-gray-400 font-normal">({team.code})</span>
                        </td>
                        <td className="px-4 py-3 text-center text-gray-600 dark:text-gray-300">{team.played}</td>
                        <td className="px-4 py-3 text-center text-gray-600 dark:text-gray-300">
                          {team.wins}-{team.draws}-{team.losses}
                        </td>
                        <td className="px-4 py-3 text-center text-xs font-semibold">
                          <span className="text-amber-500">{team.gold}G</span> ·{' '}
                          <span className="text-slate-400">{team.silver}S</span> ·{' '}
                          <span className="text-orange-600">{team.bronze}B</span>
                        </td>
                        <td className="px-4 py-3 text-right font-black text-indigo-600 dark:text-indigo-400">
                          {team.total_points}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ARCHIVED SEASONS */}
      {activeTab === 'archives' && (
        <div className="space-y-4">
          {archivedSeasons.length === 0 ? (
            <div className="bg-white dark:bg-gray-900 border border-dashed border-gray-300 dark:border-gray-700 rounded-2xl p-10 text-center">
              <Archive className="w-10 h-10 text-gray-400 mx-auto mb-3" />
              <h3 className="text-base font-bold text-gray-800 dark:text-gray-200">No Archived Seasons Yet</h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md mx-auto mt-1">
                When your current season finishes, click <strong>Archive &amp; Start New Season</strong> to freeze final standings and carry over your school setup to next term.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {archivedSeasons.map((season) => {
                const snap = season.summary_snapshot || {};
                return (
                  <div
                    key={season.id}
                    className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-5 flex flex-col justify-between shadow-sm"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                            <Archive className="w-3 h-3" /> Archived · {season.term} {season.year}
                          </span>
                          <h3 className="text-lg font-black text-gray-900 dark:text-white mt-1.5">{season.name}</h3>
                        </div>
                        {snap.champion && (
                          <div className="text-right">
                            <div className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400 flex items-center justify-end gap-1">
                              <Trophy className="w-3 h-3" /> Champion
                            </div>
                            <div className="text-sm font-black text-gray-900 dark:text-white">{snap.champion.name}</div>
                            <div className="text-[11px] text-gray-500">{snap.champion.total_points} pts</div>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2 mt-4 text-center">
                        <div className="bg-gray-50 dark:bg-gray-800/60 rounded-xl p-2">
                          <div className="text-xs font-black text-gray-900 dark:text-white">{snap.counts?.completed_fixtures ?? season.fixtures_count ?? 0}</div>
                          <div className="text-[10px] text-gray-500">Fixtures</div>
                        </div>
                        <div className="bg-gray-50 dark:bg-gray-800/60 rounded-xl p-2">
                          <div className="text-xs font-black text-gray-900 dark:text-white">{snap.counts?.completed_athletics_events ?? season.athletics_count ?? 0}</div>
                          <div className="text-[10px] text-gray-500">Athletics</div>
                        </div>
                        <div className="bg-gray-50 dark:bg-gray-800/60 rounded-xl p-2">
                          <div className="text-xs font-black text-gray-900 dark:text-white">{snap.sport_winners?.length || 0}</div>
                          <div className="text-[10px] text-gray-500">Sport Titles</div>
                        </div>
                      </div>

                      {season.notes && (
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-3 italic">"{season.notes}"</p>
                      )}
                    </div>

                    <div className="mt-4 pt-3 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-gray-400">
                        Archived {season.archived_at ? new Date(season.archived_at).toLocaleDateString() : ''}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() =>
                            downloadSeasonWrapUpPdf({
                              schoolName: seasonsData?.school_name || 'School',
                              seasonName: season.name,
                              snapshot: snap,
                              records: records.filter((r) => !r.season_id || r.season_id === season.id)
                            })
                          }
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 transition-colors cursor-pointer"
                          title="Download Season Wrap-Up PDF"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          <span>PDF</span>
                        </button>
                        <button
                          onClick={() => setSelectedArchiveId(season.id)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View Archive</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SCHOOL RECORDS & HALL OF FAME */}
      {activeTab === 'records' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={recordSportFilter}
                onChange={(e) => setRecordSportFilter(e.target.value)}
                className="px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-gray-200"
              >
                {uniqueSports.map((sp) => (
                  <option key={sp} value={sp}>
                    {sp === 'all' ? 'All Sports & Categories' : sp}
                  </option>
                ))}
              </select>

              <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 dark:text-gray-300 cursor-pointer ml-2">
                <input
                  type="checkbox"
                  checked={includeBrokenRecords}
                  onChange={(e) => setIncludeBrokenRecords(e.target.checked)}
                  className="rounded border-gray-300"
                />
                <span>Show broken historical records</span>
              </label>
            </div>

            {canManage && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => syncRecordsMutation.mutate()}
                  disabled={syncRecordsMutation.isPending}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{syncRecordsMutation.isPending ? 'Scanning...' : 'Sync from Athletics'}</span>
                </button>
                <button
                  onClick={() => setShowAddRecordModal(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Record</span>
                </button>
              </div>
            )}
          </div>

          {loadingRecords ? (
            <div className="py-10 text-center text-gray-400 text-xs">Loading school records...</div>
          ) : records.length === 0 ? (
            <div className="bg-white dark:bg-gray-900 border border-dashed border-gray-300 dark:border-gray-700 rounded-2xl p-10 text-center">
              <Medal className="w-10 h-10 text-amber-400 mx-auto mb-3" />
              <h3 className="text-base font-bold text-gray-800 dark:text-gray-200">No School Records Recorded Yet</h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md mx-auto mt-1">
                Click <strong>Sync from Athletics</strong> to automatically extract fastest times and longest distances from your events, or add historical school records manually.
              </p>
            </div>
          ) : (
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 dark:bg-gray-800/50 text-xs uppercase text-gray-500 dark:text-gray-400">
                    <tr>
                      <th className="px-4 py-3 text-left">Sport &amp; Event</th>
                      <th className="px-4 py-3 text-left">Category</th>
                      <th className="px-4 py-3 text-left">Record</th>
                      <th className="px-4 py-3 text-left">Record Holder</th>
                      <th className="px-4 py-3 text-left">Season / Date</th>
                      {canManage && <th className="px-4 py-3 text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {records.map((rec) => (
                      <tr
                        key={rec.id}
                        className={`hover:bg-gray-50 dark:hover:bg-gray-800/40 ${!rec.is_active ? 'opacity-60' : ''}`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-bold text-gray-900 dark:text-white flex items-center gap-2">
                            {rec.is_active ? (
                              <Trophy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            ) : (
                              <History className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                            )}
                            <span>{rec.event_name}</span>
                          </div>
                          <div className="text-[11px] text-gray-500">{rec.sport_name}</div>
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-gray-600 dark:text-gray-300">
                          {rec.category || 'Open'}
                        </td>
                        <td className="px-4 py-3">
                          <span className="px-2.5 py-1 rounded-lg text-xs font-black bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300">
                            {rec.record_value}
                          </span>
                          {!rec.is_active && (
                            <span className="ml-1.5 text-[10px] font-bold uppercase text-rose-500">Broken</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-gray-900 dark:text-white">{rec.holder_name}</div>
                          {rec.team_name && (
                            <div className="text-[11px] text-gray-500">
                              {rec.team_name} {rec.team_code ? `(${rec.team_code})` : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-500">
                          <div>{rec.season_name || 'Historical'}</div>
                          <div className="text-[11px] text-gray-400">
                            {rec.achieved_at ? new Date(rec.achieved_at).toLocaleDateString() : ''}
                          </div>
                        </td>
                        {canManage && (
                          <td className="px-4 py-3 text-right">
                            <button
                              onClick={() => {
                                if (window.confirm('Delete this school record?')) {
                                  deleteRecordMutation.mutate(rec.id);
                                }
                              }}
                              className="p-1.5 text-gray-400 hover:text-rose-500 rounded-lg cursor-pointer"
                              title="Delete Record"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: QUICK-START BLUEPRINTS & OFFICIAL RECEIPTS */}
      {activeTab === 'setup' && canManage && (
        <div className="space-y-6">
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-black text-gray-900 dark:text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-500" /> 1-Click School Sport Blueprints
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Instantly pre-load standard sports, scoring rules, venues, and track/pool events for a new season without duplicate entries.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {blueprints.map((bp) => (
                <div
                  key={bp.id}
                  className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300">
                      {bp.badge}
                    </span>
                    <h4 className="text-sm font-black text-gray-900 dark:text-white mt-2">{bp.name}</h4>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">{bp.description}</p>
                  </div>
                  <button
                    onClick={() => {
                      if (window.confirm(`Apply "${bp.name}" blueprint to your school workspace?`)) {
                        applyBlueprintMutation.mutate(bp.id);
                      }
                    }}
                    disabled={applyBlueprintMutation.isPending}
                    className="mt-4 w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer transition-colors"
                  >
                    {applyBlueprintMutation.isPending ? 'Applying...' : 'Apply Blueprint'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800">
              <h3 className="text-sm font-black text-gray-900 dark:text-white flex items-center gap-2">
                <Receipt className="w-4 h-4 text-emerald-500" /> Official Payment Receipts
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Download stamped PDF receipts for your school bursar and audit records.
              </p>
            </div>
            {receipts.length === 0 ? (
              <div className="p-8 text-center text-xs text-gray-400">
                No official receipts recorded yet. Receipts appear automatically when your term or annual license is confirmed.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 dark:bg-gray-800/60 text-gray-500 uppercase text-[10px]">
                    <tr>
                      <th className="px-4 py-2.5 text-left">Receipt #</th>
                      <th className="px-4 py-2.5 text-left">Plan</th>
                      <th className="px-4 py-2.5 text-left">Amount</th>
                      <th className="px-4 py-2.5 text-left">Date Paid</th>
                      <th className="px-4 py-2.5 text-right">Download</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {receipts.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-3 font-mono font-bold text-gray-900 dark:text-white">{r.receipt_number}</td>
                        <td className="px-4 py-3 font-semibold">{r.billing_cycle === 'annual' ? 'Annual (365d)' : 'Per Term (120d)'}</td>
                        <td className="px-4 py-3 font-black text-emerald-600 dark:text-emerald-400">${Number(r.amount_usd).toFixed(2)}</td>
                        <td className="px-4 py-3 text-gray-500">{new Date(r.paid_at).toLocaleDateString()}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => downloadOfficialReceiptPdf(r)}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold hover:bg-emerald-100 cursor-pointer"
                          >
                            <FileDown className="w-3.5 h-3.5" /> PDF Receipt
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: ARCHIVE & ROLLOVER */}
      {showRolloverModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Archive className="w-5 h-5 text-emerald-500" />
                <h3 className="text-lg font-black text-gray-900 dark:text-white">Archive &amp; Roll Over to New Season</h3>
              </div>
              <button onClick={() => setShowRolloverModal(false)} className="text-gray-400 hover:text-gray-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 rounded-xl p-3 text-xs text-emerald-800 dark:text-emerald-200 mb-4 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> What stays intact automatically:
              </div>
              <p>
                All houses/teams, venues, sports &amp; scoring rules, staff accounts, and your public link remain unchanged. Current fixtures and results are safely archived under <strong>{currentSeason?.name}</strong>.
              </p>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">New Season Name *</label>
                  <input
                    type="text"
                    value={rolloverForm.new_season_name}
                    onChange={(e) => setRolloverForm({ ...rolloverForm, new_season_name: e.target.value })}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                    placeholder="e.g. Term 1 2027"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Term / Period</label>
                  <select
                    value={rolloverForm.new_term}
                    onChange={(e) => setRolloverForm({ ...rolloverForm, new_term: e.target.value })}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  >
                    <option value="Term 1">Term 1</option>
                    <option value="Term 2">Term 2</option>
                    <option value="Term 3">Term 3</option>
                    <option value="Annual">Annual</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Year</label>
                  <input
                    type="number"
                    value={rolloverForm.new_year}
                    onChange={(e) => setRolloverForm({ ...rolloverForm, new_year: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">New Event Title (Public Header)</label>
                  <input
                    type="text"
                    value={rolloverForm.new_event_title}
                    onChange={(e) => setRolloverForm({ ...rolloverForm, new_event_title: e.target.value })}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                    placeholder="e.g. Inter-House Athletics 2027"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Archive Notes (Optional)</label>
                <textarea
                  rows={2}
                  value={rolloverForm.notes}
                  onChange={(e) => setRolloverForm({ ...rolloverForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  placeholder="Highlights or closing remarks for the archived season..."
                />
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rolloverForm.extract_records}
                    onChange={(e) => setRolloverForm({ ...rolloverForm, extract_records: e.target.checked })}
                  />
                  <span>Auto-extract new/broken Athletics &amp; Aquatics records into Hall of Fame</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rolloverForm.record_champion}
                    onChange={(e) => setRolloverForm({ ...rolloverForm, record_champion: e.target.checked })}
                  />
                  <span>Log current overall season champion in Hall of Fame</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-6">
              <button
                onClick={() => setShowRolloverModal(false)}
                className="px-4 py-2 text-xs font-bold rounded-xl border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => rolloverMutation.mutate(rolloverForm)}
                disabled={rolloverMutation.isPending || !rolloverForm.new_season_name.trim()}
                className="px-5 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white shadow-md cursor-pointer disabled:opacity-50"
              >
                {rolloverMutation.isPending ? 'Archiving & Rolling Over...' : 'Confirm Archive & Rollover'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ADD SCHOOL RECORD */}
      {showAddRecordModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-black text-gray-900 dark:text-white flex items-center gap-2">
                <Award className="w-5 h-5 text-amber-500" /> Add School Record
              </h3>
              <button onClick={() => setShowAddRecordModal(false)} className="text-gray-400 hover:text-gray-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Sport *</label>
                <input
                  type="text"
                  value={recordForm.sport_name}
                  onChange={(e) => setRecordForm({ ...recordForm, sport_name: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  placeholder="Athletics / Swimming"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Event Name *</label>
                <input
                  type="text"
                  value={recordForm.event_name}
                  onChange={(e) => setRecordForm({ ...recordForm, event_name: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  placeholder="100m Sprint / Long Jump"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Age / Division</label>
                <input
                  type="text"
                  value={recordForm.category}
                  onChange={(e) => setRecordForm({ ...recordForm, category: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  placeholder="U16 Boys / Open"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Record Type</label>
                <select
                  value={recordForm.record_type}
                  onChange={(e) => setRecordForm({ ...recordForm, record_type: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                >
                  <option value="time">Time (lower is better)</option>
                  <option value="distance">Distance / Height (higher is better)</option>
                  <option value="points">Points (higher is better)</option>
                  <option value="championship">Championship Title</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Record Value *</label>
                <input
                  type="text"
                  value={recordForm.record_value}
                  onChange={(e) => setRecordForm({ ...recordForm, record_value: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  placeholder="e.g. 11.24s or 6.45m"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Holder Name *</label>
                <input
                  type="text"
                  value={recordForm.holder_name}
                  onChange={(e) => setRecordForm({ ...recordForm, holder_name: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  placeholder="Athlete or House name"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">House / Team</label>
                <input
                  type="text"
                  value={recordForm.team_name}
                  onChange={(e) => setRecordForm({ ...recordForm, team_name: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  placeholder="e.g. Zambezi House"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Date Achieved</label>
                <input
                  type="date"
                  value={recordForm.achieved_at}
                  onChange={(e) => setRecordForm({ ...recordForm, achieved_at: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => setShowAddRecordModal(false)}
                className="px-4 py-2 text-xs font-bold rounded-xl border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => addRecordMutation.mutate(recordForm)}
                disabled={addRecordMutation.isPending}
                className="px-5 py-2 text-xs font-bold rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
              >
                {addRecordMutation.isPending ? 'Saving...' : 'Save Record'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: VIEW ARCHIVED SEASON DETAIL */}
      {selectedArchiveId && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-black text-gray-900 dark:text-white">
                  {archiveDetail?.season?.name || 'Season Archive'}
                </h3>
                <p className="text-xs text-gray-500">
                  Read-only historical snapshot · {archiveDetail?.season?.term} {archiveDetail?.season?.year}
                </p>
              </div>
              <button onClick={() => setSelectedArchiveId(null)} className="text-gray-400 hover:text-gray-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {loadingArchiveDetail ? (
                <div className="py-10 text-center text-gray-400 text-xs">Loading archived snapshot...</div>
              ) : (
                <>
                  {archiveDetail?.snapshot?.overall_standings?.length > 0 && (
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-wider text-gray-500 mb-2">Final Overall Standings</h4>
                      <div className="border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
                        <table className="w-full text-xs">
                          <thead className="bg-gray-50 dark:bg-gray-800 text-gray-500">
                            <tr>
                              <th className="px-3 py-2 text-left">#</th>
                              <th className="px-3 py-2 text-left">House / Team</th>
                              <th className="px-3 py-2 text-center">W-D-L</th>
                              <th className="px-3 py-2 text-center">Medals</th>
                              <th className="px-3 py-2 text-right">Points</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                            {archiveDetail.snapshot.overall_standings.map((t, i) => (
                              <tr key={t.team_id || i}>
                                <td className="px-3 py-2 font-bold">{i + 1}</td>
                                <td className="px-3 py-2 font-bold text-gray-900 dark:text-white">{t.name}</td>
                                <td className="px-3 py-2 text-center">{t.wins}-{t.draws}-{t.losses}</td>
                                <td className="px-3 py-2 text-center">{t.gold}G · {t.silver}S · {t.bronze}B</td>
                                <td className="px-3 py-2 text-right font-black text-indigo-600 dark:text-indigo-400">{t.total_points}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {archiveDetail?.fixtures?.length > 0 && (
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-wider text-gray-500 mb-2">
                        Archived Fixtures ({archiveDetail.fixtures.length})
                      </h4>
                      <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                        {archiveDetail.fixtures.map((f) => (
                          <div
                            key={f.id}
                            className="flex items-center justify-between text-xs bg-gray-50 dark:bg-gray-800/50 rounded-lg px-3 py-2"
                          >
                            <span className="text-gray-500 font-semibold w-28 truncate">{f.sport_name}</span>
                            <span className="font-bold text-gray-900 dark:text-white flex-1 text-center">
                              {f.team_a_name} <span className="text-indigo-600 dark:text-indigo-400 mx-1">{f.score_a ?? '-'} : {f.score_b ?? '-'}</span> {f.team_b_name}
                            </span>
                            <span className="text-[10px] uppercase font-bold text-gray-400 w-20 text-right">{f.status}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
