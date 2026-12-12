import React, { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  useSettings, useFixtures, useSports, useTeams
} from '../hooks/useFixtures.js';
import { useLogStandings } from '../hooks/useStandings.js';
import { athleticsApi, analyticsApi, scoresApi, standingsApi, reportsApi } from '../api.js';
import {
  Download, Trophy, Award, Calendar, Users,
  Sparkles, Printer, Table, Clock, Medal, Filter, CheckCircle2,
  Plus, Edit3, Trash2, Copy, Star, FileText, Search, RefreshCw, Layers
} from 'lucide-react';
import {
  generateCustomReportPDF,
  generateCustomReportCSV,
  buildCustomReportRowsFromLocalData,
  REPORT_DOMAINS
} from '../utils/customReportEngine.js';
import CustomReportBuilderModal from '../components/CustomReportBuilderModal.jsx';
import {
  resolveSportScoringMode,
  isHeadToHeadMatchFixture,
  aggregateIndividualMedals,
  exportOverallShieldPDF,
  exportOverallShieldCSV,
  exportMatchResultsPDF,
  exportMatchResultsCSV,
  exportPlacementResultsLedgerPDF,
  exportPlacementResultsLedgerCSV,
  exportSportStandingsPDF,
  exportSportStandingsCSV,
  exportAthleticsMeetPDF,
  exportAthleticsMeetCSV,
  exportIndividualMedalsPDF,
  exportIndividualMedalsCSV,
  exportTopScorersPDF,
  exportTopScorersCSV,
  exportAuditTrailCSV,
  exportTeamDelegationPDF,
  exportMasterTournamentPack
} from '../utils/tournamentReports.js';

export default function ReportsPage() {
  const { data: settings } = useSettings();
  const { data: fixtures } = useFixtures();
  const { data: sports } = useSports();
  const { data: teams } = useTeams();
  const { data: logData } = useLogStandings();

  const [selectedSport] = useState('All');
  const [selectedTeamCode, setSelectedTeamCode] = useState('');

  // Custom Reports Tab & Builder State
  const [activeMainTab, setActiveMainTab] = useState('predefined'); // 'predefined' | 'custom'
  const [isBuilderOpen, setIsBuilderOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [templateCategoryFilter, setTemplateCategoryFilter] = useState('all');
  const [templateSearchQuery, setTemplateSearchQuery] = useState('');
  const [exportingTemplateId, setExportingTemplateId] = useState(null);

  // Fetch Saved Custom Report Templates
  const {
    data: reportTemplates = [],
    refetch: refetchTemplates,
    isLoading: templatesLoading
  } = useQuery({
    queryKey: ['report-templates'],
    queryFn: async () => {
      try {
        const res = await reportsApi.getTemplates();
        return res.data || [];
      } catch {
        return [];
      }
    }
  });

  // Individual Medals & Immediate Post-Event Awards filters
  const [medalEventFilter, setMedalEventFilter] = useState('All');
  const [medalSportFilter, setMedalSportFilter] = useState('All');
  const [medalCategoryFilter, setMedalCategoryFilter] = useState('All');
  const [medalTeamFilter, setMedalTeamFilter] = useState('All');
  const [medalPreviewTab, setMedalPreviewTab] = useState('auto'); // 'auto' | 'individual' | 'team' | 'event'

  // Fetch Athletics & Aquatics events
  const { data: athleticsEvents } = useQuery({
    queryKey: ['athletics-events-reports'],
    queryFn: async () => {
      try {
        const res = await athleticsApi.getEvents();
        return res.data || [];
      } catch {
        return [];
      }
    }
  });

  // Fetch Top Scorers / Analytics
  const { data: analyticsData } = useQuery({
    queryKey: ['analytics-reports', selectedSport],
    queryFn: async () => {
      try {
        const res = await analyticsApi.getStats({ sport: selectedSport });
        return res.data || {};
      } catch {
        return {};
      }
    }
  });

  // Fetch Audit Logs
  const { data: auditLogs } = useQuery({
    queryKey: ['score-audit-logs'],
    queryFn: async () => {
      try {
        const res = await scoresApi.getLogs();
        return res.data || [];
      } catch {
        return [];
      }
    }
  });

  // Fetch all sports standings WITH full sport scoring metadata so placement sports never use P/W/D/L
  const { data: allSportsStandings } = useQuery({
    queryKey: ['all-sports-standings', sports],
    queryFn: async () => {
      if (!sports || sports.length === 0) return [];
      const list = [];
      for (const sp of sports) {
        try {
          const res = await standingsApi.getBySport(sp.name);
          list.push({
            sportName: sp.name,
            scoring_type: sp.scoring_type,
            scoring_system: sp.scoring_system,
            sport: sp,
            standings: res.data || []
          });
        } catch { }
      }
      return list;
    },
    enabled: !!sports && sports.length > 0
  });

  // Strictly filter out placement heats/relays returned by /api/fixtures union
  const matchFixtures = useMemo(
    () => (fixtures || []).filter(isHeadToHeadMatchFixture),
    [fixtures]
  );

  // Sport-Intelligence Classification of Current Workspace
  const placementSportsList = useMemo(
    () => (sports || []).filter(s => resolveSportScoringMode(s) === 'placement'),
    [sports]
  );
  const matchSportsList = useMemo(
    () => (sports || []).filter(s => resolveSportScoringMode(s) !== 'placement'),
    [sports]
  );

  const hasPlacementSports = placementSportsList.length > 0 || (athleticsEvents?.length || 0) > 0;
  const hasMatchSports = matchSportsList.length > 0 || matchFixtures.length > 0;
  const isPlacementOnly = hasPlacementSports && !hasMatchSports;

  const orgName = settings?.org_name || 'FixtureGrid Workspace';
  const eventTitle = settings?.event_title || 'Tournament Championship';
  const completedFixturesCount = matchFixtures.filter(f => f.status === 'completed' || f.status === 'draw').length;
  const totalFixturesCount = matchFixtures.length;
  const completedEventsList = useMemo(
    () => (athleticsEvents || [])
      .filter(e => e.status === 'completed')
      .slice()
      .sort((a, b) => {
        const tA = a.scheduled_at ? new Date(a.scheduled_at).getTime() : 0;
        const tB = b.scheduled_at ? new Date(b.scheduled_at).getTime() : 0;
        if (tB !== tA) return tB - tA;
        return Number(b.id || 0) - Number(a.id || 0);
      }),
    [athleticsEvents]
  );
  const totalEventsCount = athleticsEvents?.length || 0;

  // Extract unique categories across placement events for filtering
  const availableCategories = useMemo(() => {
    const set = new Set();
    (athleticsEvents || []).forEach(ev => {
      if (ev.category && ev.category.trim()) set.add(ev.category.trim());
    });
    return Array.from(set).sort();
  }, [athleticsEvents]);

  // Compute live Individual Medals & Awards data from athleticsEvents + active filters
  const activeMedalFilters = useMemo(() => ({
    eventId: medalEventFilter,
    sportName: medalSportFilter,
    category: medalCategoryFilter,
    teamCode: medalTeamFilter
  }), [medalEventFilter, medalSportFilter, medalCategoryFilter, medalTeamFilter]);

  const medalReport = useMemo(
    () => aggregateIndividualMedals(athleticsEvents || [], activeMedalFilters),
    [athleticsEvents, activeMedalFilters]
  );

  const hasNamedMedalists = useMemo(
    () => medalReport.individuals.some(ind => !ind.isUnnamed),
    [medalReport.individuals]
  );
  const effectiveMedalTab = medalPreviewTab === 'auto'
    ? (hasNamedMedalists ? 'individual' : 'event')
    : medalPreviewTab;

  const allMedalsSummary = useMemo(
    () => aggregateIndividualMedals(athleticsEvents || [], {}).summary,
    [athleticsEvents]
  );

  // Normalise logData
  const logLeaderboard = Array.isArray(logData) ? logData : (logData?.leaderboard || []);
  const champion = logLeaderboard[0];
  const championPoints = champion ? (champion.total_points ?? champion.total ?? champion.points ?? 0) : 0;

  // Custom Report Handlers
  const resolveTemplateRows = async (template) => {
    const queryParams = {
      dataSource: template.data_source,
      filters: template.config?.filters || {},
      columns: template.config?.columns || [],
      groupBy: template.config?.groupBy || 'none',
      limit: 2000
    };
    try {
      const res = await reportsApi.previewReport(queryParams);
      const apiRows = res.data?.rows || [];
      if (apiRows.length > 0) return apiRows;
    } catch (err) {
      console.warn('Preview API failed, falling back to local tournament state:', err);
    }
    return buildCustomReportRowsFromLocalData({
      ...queryParams,
      athleticsEvents: athleticsEvents || [],
      matchFixtures: matchFixtures || [],
      logLeaderboard: logLeaderboard || [],
      teams: teams || []
    });
  };

  const handleRunTemplatePDF = async (template) => {
    setExportingTemplateId(template.id);
    try {
      const rows = await resolveTemplateRows(template);
      generateCustomReportPDF(template, rows, {
        eventTitle: settings?.event_title || 'Tournament Championship',
        orgName: settings?.org_name || ''
      });
    } catch (err) {
      alert('Failed to generate custom PDF: ' + (err.message || 'Error'));
    } finally {
      setExportingTemplateId(null);
    }
  };

  const handleRunTemplateCSV = async (template) => {
    setExportingTemplateId(template.id);
    try {
      const rows = await resolveTemplateRows(template);
      generateCustomReportCSV(template, rows);
    } catch (err) {
      alert('Failed to generate CSV: ' + (err.message || 'Error'));
    } finally {
      setExportingTemplateId(null);
    }
  };

  const handleEditTemplate = (template) => {
    setEditingTemplate(template);
    setIsBuilderOpen(true);
  };

  const handleDuplicateTemplate = (template) => {
    const clone = {
      ...template,
      id: null,
      name: `${template.name} (Copy)`
    };
    setEditingTemplate(clone);
    setIsBuilderOpen(true);
  };

  const handleDeleteTemplate = async (templateId) => {
    if (!window.confirm('Are you sure you want to delete this custom report format?')) return;
    try {
      await reportsApi.deleteTemplate(templateId);
      refetchTemplates();
    } catch (err) {
      alert('Failed to delete template: ' + (err.response?.data?.error || err.message));
    }
  };

  const handleToggleFavorite = async (template) => {
    try {
      await reportsApi.updateTemplate(template.id, {
        is_favorite: !template.is_favorite
      });
      refetchTemplates();
    } catch (err) {
      console.error('Failed to toggle favorite:', err);
    }
  };

  const filteredTemplates = useMemo(() => {
    return reportTemplates.filter(t => {
      if (templateCategoryFilter === 'favorites' && !t.is_favorite) return false;
      if (templateCategoryFilter !== 'all' && templateCategoryFilter !== 'favorites' && t.category !== templateCategoryFilter) return false;
      if (templateSearchQuery.trim()) {
        const q = templateSearchQuery.toLowerCase();
        const matchName = (t.name || '').toLowerCase().includes(q);
        const matchDesc = (t.description || '').toLowerCase().includes(q);
        const matchSource = (t.data_source || '').toLowerCase().includes(q);
        if (!matchName && !matchDesc && !matchSource) return false;
      }
      return true;
    });
  }, [reportTemplates, templateCategoryFilter, templateSearchQuery]);

  const favoritesCount = useMemo(() => reportTemplates.filter(t => t.is_favorite).length, [reportTemplates]);

  const handleDownloadMaster = () => {
    exportMasterTournamentPack({
      settings,
      logData,
      fixtures: matchFixtures,
      sportsWithStandings: allSportsStandings || [],
      athleticsEvents: athleticsEvents || [],
      topScorers: analyticsData?.topScorers || []
    });
  };

  const handleDownloadDelegation = () => {
    if (!selectedTeamCode) return;
    const team = teams?.find(t => t.code === selectedTeamCode || String(t.id) === String(selectedTeamCode));
    if (!team) return;
    exportTeamDelegationPDF({
      team,
      fixtures: matchFixtures,
      athleticsEvents: athleticsEvents || [],
      logData,
      settings,
      sports: sports || []
    });
  };

  const isSingleEventSelected = medalEventFilter !== 'All';

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Hero Header Banner */}
      <div className="rounded-2xl p-6 sm:p-8 bg-gradient-to-br from-blue-700 via-indigo-700 to-slate-900 text-white shadow-xl relative overflow-hidden">
        <div className="absolute right-0 top-0 -mt-10 -mr-10 w-72 h-72 bg-blue-500/20 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md border border-white/15 text-xs font-semibold text-blue-200">
              <Trophy className="w-3.5 h-3.5 text-yellow-300" />
              <span>Official Tournament Records &amp; Awards Center</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">{eventTitle}</h1>
            <p className="text-sm text-blue-100 max-w-xl">
              Sport-intelligent reporting and immediate post-event awards center for <strong>{orgName}</strong>. Export print-ready ceremony sheets, individual medal tallies, and official standings.
            </p>
            {champion && (
              <div className="flex items-center gap-2 text-xs font-medium text-amber-200 pt-1">
                <Sparkles className="w-4 h-4 text-yellow-300 shrink-0" />
                <span>Current Tournament Leader: <strong>{champion.name || champion.code}</strong> with {championPoints} total points</span>
              </div>
            )}
          </div>

          <div className="shrink-0 flex flex-col sm:flex-row gap-3 w-full md:w-auto">
            <button
              type="button"
              onClick={handleDownloadMaster}
              className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-white text-slate-900 hover:bg-blue-50 font-bold text-xs shadow-lg transition-all cursor-pointer transform hover:-translate-y-0.5"
            >
              <Download className="w-4 h-4 text-blue-600" />
              <span>Download Master Post-Tournament Dossier (PDF)</span>
            </button>
          </div>
        </div>

        {/* Sport-Intelligent Quick Stats Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 pt-6 border-t border-white/10 text-xs">
          {isPlacementOnly ? (
            <div>
              <span className="text-blue-200 block text-[11px]">Completed Events</span>
              <span className="text-lg font-bold">{completedEventsList.length} / {totalEventsCount}</span>
            </div>
          ) : (
            <div>
              <span className="text-blue-200 block text-[11px]">Completed Fixtures</span>
              <span className="text-lg font-bold">{completedFixturesCount} / {totalFixturesCount}</span>
            </div>
          )}
          <div>
            <span className="text-blue-200 block text-[11px]">Participating Teams</span>
            <span className="text-lg font-bold">{teams?.length || 0} Teams</span>
          </div>
          <div>
            <span className="text-blue-200 block text-[11px]">Sporting Codes</span>
            <span className="text-lg font-bold">{sports?.length || 0} Disciplines</span>
          </div>
          {isPlacementOnly ? (
            <div>
              <span className="text-blue-200 block text-[11px]">Individual Medals Won</span>
              <span className="text-lg font-bold">{allMedalsSummary.totalMedals} Medals</span>
            </div>
          ) : (
            <div>
              <span className="text-blue-200 block text-[11px]">Placement Events</span>
              <span className="text-lg font-bold">{completedEventsList.length} / {totalEventsCount} Done</span>
            </div>
          )}
        </div>
      </div>

      {/* Top Main Tab Navigation */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveMainTab('predefined')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs transition-all cursor-pointer ${activeMainTab === 'predefined'
                ? 'bg-blue-600 text-white shadow-md'
                : 'bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
          >
            <Award className="w-4 h-4" />
            <span>Predefined Official Reports</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${activeMainTab === 'predefined' ? 'bg-blue-700 text-blue-100' : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
              }`}>
              Standard
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveMainTab('custom')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs transition-all cursor-pointer ${activeMainTab === 'custom'
                ? 'bg-blue-600 text-white shadow-md'
                : 'bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
          >
            <Sparkles className="w-4 h-4 text-amber-300" />
            <span>Custom Reports &amp; Saved Formats</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${activeMainTab === 'custom' ? 'bg-blue-700 text-blue-100' : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
              }`}>
              {reportTemplates.length}
            </span>
          </button>
        </div>

        {activeMainTab === 'custom' && (
          <button
            type="button"
            onClick={() => {
              setEditingTemplate(null);
              setIsBuilderOpen(true);
            }}
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ Create Custom Report Format</span>
          </button>
        )}
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: PREDEFINED OFFICIAL REPORTS (PRESERVED 100%)                   */}
      {/* ===================================================================== */}
      {activeMainTab === 'predefined' && (
        <div className="space-y-6">
          {(hasPlacementSports || !sports || sports.length === 0) && (
            <div className="k-card p-5 sm:p-6 border-2 border-amber-300/70 dark:border-amber-700/50 bg-gradient-to-br from-amber-50/40 via-white to-yellow-50/30 dark:from-slate-900 dark:via-slate-900 dark:to-amber-950/15 shadow-md space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 border border-amber-300/60 dark:border-amber-700">
                      <Medal className="w-3.5 h-3.5" />
                      Immediate Awards &amp; Individual Medals
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                      {medalReport.summary.totalMedals} medals across {medalReport.summary.totalIndividuals} individuals ({medalReport.summary.eventsCount} completed events)
                    </span>
                  </div>
                  <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                    Medals Won Per Individual &amp; Post-Event Team Presentation Report
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                    Report on individual Gold, Silver, and Bronze winners immediately after each event finishes or across the entire meet, grouped by <strong>individual athlete</strong> and by <strong>team / house</strong> so medals can be presented right away.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => exportIndividualMedalsPDF({
                      events: athleticsEvents || [],
                      settings,
                      filters: activeMedalFilters
                    })}
                    className="flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-sm transition-colors cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>
                      {isSingleEventSelected
                        ? 'Print Event Ceremony Sheet (PDF)'
                        : 'Print Individual Medals & Team Awards (PDF)'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportIndividualMedalsCSV({
                      events: athleticsEvents || [],
                      filters: activeMedalFilters
                    })}
                    className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                    title="Export Individual Medals to CSV / Excel"
                  >
                    <Table className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </button>
                </div>
              </div>

              {/* Filter Bar for Immediate Post-Event / Team / Category Selection */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-amber-200/60 dark:border-slate-800">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    <Filter className="w-3 h-3 inline mr-1" />
                    Event (Immediate Ceremony)
                  </label>
                  <select
                    value={medalEventFilter}
                    onChange={(e) => setMedalEventFilter(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="All">All Completed Events ({completedEventsList.length})</option>
                    {completedEventsList.map(ev => (
                      <option key={ev.id} value={String(ev.id)}>
                        {ev.name}{ev.category ? ` (${ev.category})` : ''} — {ev.sport_name || 'Meet'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Placement Sport
                  </label>
                  <select
                    value={medalSportFilter}
                    onChange={(e) => setMedalSportFilter(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="All">All Placement Sports</option>
                    {placementSportsList.map(sp => (
                      <option key={sp.id || sp.name} value={sp.name}>{sp.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Grade / Age Category
                  </label>
                  <select
                    value={medalCategoryFilter}
                    onChange={(e) => setMedalCategoryFilter(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="All">All Categories</option>
                    {availableCategories.map(cat => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Team / House Filter
                  </label>
                  <select
                    value={medalTeamFilter}
                    onChange={(e) => setMedalTeamFilter(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="All">All Teams / Houses</option>
                    {(teams || []).map(t => (
                      <option key={t.id || t.code} value={t.code || t.id}>
                        {t.name} ({t.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* View Mode Switcher + Summary Pills */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 w-fit">
                  <button
                    type="button"
                    onClick={() => setMedalPreviewTab('event')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${effectiveMedalTab === 'event'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                  >
                    Event Podiums ({medalReport.byEvent.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMedalPreviewTab('team')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${effectiveMedalTab === 'team'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                  >
                    Awards By Team ({medalReport.byTeam.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMedalPreviewTab('individual')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${effectiveMedalTab === 'individual'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                  >
                    Medals Per Individual ({medalReport.individuals.length})
                  </button>
                </div>

                <div className="flex items-center gap-3 text-xs font-semibold">
                  <span className="px-2.5 py-1 rounded-lg bg-yellow-100/80 dark:bg-yellow-950/40 text-yellow-800 dark:text-yellow-300">
                    🥇 {medalReport.summary.totalGold} Gold
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    🥈 {medalReport.summary.totalSilver} Silver
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-orange-100/80 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300">
                    🥉 {medalReport.summary.totalBronze} Bronze
                  </span>
                </div>
              </div>

              {/* Live Interactive Preview Table / Cards */}
              {medalReport.individuals.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No completed podium placements (1st, 2nd, or 3rd) match the selected filters yet. Log event placements on the <strong>Athletics &amp; Aquatics</strong> page to immediately generate individual medal awards here.
                </div>
              ) : effectiveMedalTab === 'individual' ? (
                <div className="overflow-x-auto max-h-80 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <table className="w-full text-xs text-left">
                    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[11px] uppercase font-bold text-slate-600 dark:text-slate-300 z-10">
                      <tr>
                        <th className="py-2.5 px-3 text-center w-12">#</th>
                        <th className="py-2.5 px-3">Individual / Athlete</th>
                        <th className="py-2.5 px-3">Team / House</th>
                        <th className="py-2.5 px-3">Category</th>
                        <th className="py-2.5 px-2 text-center">🥇 Gold</th>
                        <th className="py-2.5 px-2 text-center">🥈 Silver</th>
                        <th className="py-2.5 px-2 text-center">🥉 Bronze</th>
                        <th className="py-2.5 px-2 text-center">Total</th>
                        <th className="py-2.5 px-3">Events &amp; Winning Marks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {medalReport.individuals.map((ind, idx) => (
                        <tr key={ind.key} className="hover:bg-amber-50/40 dark:hover:bg-slate-800/50 transition-colors">
                          <td className="py-2.5 px-3 text-center font-bold text-slate-500">{idx + 1}</td>
                          <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-white">
                            {ind.athleteName}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: ind.teamColor || '#2563eb' }} />
                              {ind.teamName} {ind.teamCode ? <span className="text-[10px] text-slate-400">({ind.teamCode})</span> : null}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                            {ind.categories.join(', ') || '-'}
                          </td>
                          <td className="py-2.5 px-2 text-center font-extrabold text-yellow-700 dark:text-yellow-400">{ind.gold}</td>
                          <td className="py-2.5 px-2 text-center font-bold text-slate-600 dark:text-slate-300">{ind.silver}</td>
                          <td className="py-2.5 px-2 text-center font-bold text-orange-700 dark:text-orange-400">{ind.bronze}</td>
                          <td className="py-2.5 px-2 text-center">
                            <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-extrabold">
                              {ind.totalMedals}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                            <div className="flex flex-wrap gap-1">
                              {ind.events.map((evItem, eIdx) => (
                                <span
                                  key={`${evItem.eventId}-${eIdx}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px]"
                                >
                                  <span>{evItem.placement === 1 ? '🥇' : evItem.placement === 2 ? '🥈' : '🥉'}</span>
                                  <span className="font-medium">{evItem.eventName}</span>
                                  {evItem.mark && evItem.mark !== '-' && (
                                    <span className="font-mono text-[10px] text-slate-500">({evItem.mark})</span>
                                  )}
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : effectiveMedalTab === 'team' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1">
                  {medalReport.byTeam.map(tm => (
                    <div
                      key={tm.teamCode || tm.teamName}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                        <div className="flex items-center gap-2">
                          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: tm.teamColor || '#2563eb' }} />
                          <span className="font-extrabold text-sm text-slate-900 dark:text-white">{tm.teamName}</span>
                          {tm.teamCode && <span className="text-[11px] text-slate-400 font-mono">({tm.teamCode})</span>}
                        </div>
                        <div className="flex items-center gap-2 text-xs font-bold">
                          <span>🥇 {tm.gold}</span>
                          <span>🥈 {tm.silver}</span>
                          <span>🥉 {tm.bronze}</span>
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300">
                            {tm.totalMedals} Medals
                          </span>
                        </div>
                      </div>
                      <div className="space-y-1.5 text-xs">
                        {tm.awardItems.map((item, idx) => (
                          <div key={idx} className="flex items-center justify-between gap-2 py-1 border-b border-slate-50 dark:border-slate-800/50 last:border-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span>{item.placement === 1 ? '🥇' : item.placement === 2 ? '🥈' : '🥉'}</span>
                              <span className="font-bold text-slate-800 dark:text-slate-200 truncate">
                                {item.isUnnamed ? `${item.eventName}${item.category ? ` (${item.category})` : ''}` : item.athleteName}
                              </span>
                            </div>
                            <div className="text-right text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                              {item.isUnnamed ? (
                                <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">+{item.points} pts</span>
                              ) : (
                                <>
                                  <span>{item.eventName}{item.category ? ` (${item.category})` : ''}</span>
                                  {item.mark && item.mark !== '-' && <span className="font-mono ml-1 text-slate-700 dark:text-slate-300">· {item.mark}</span>}
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1">
                  {medalReport.byEvent.map(ev => (
                    <div
                      key={ev.eventId}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                        <div>
                          <div className="font-extrabold text-xs text-slate-900 dark:text-white">
                            {ev.eventName} {ev.category ? <span className="text-purple-600 dark:text-purple-400">({ev.category})</span> : null}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {ev.sportName}{ev.venueName ? ` · ${ev.venueName}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => exportIndividualMedalsPDF({
                            events: athleticsEvents || [],
                            settings,
                            filters: { eventId: ev.eventId }
                          })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/40 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-300 text-[11px] font-bold transition-colors cursor-pointer shrink-0"
                        >
                          <Printer className="w-3 h-3" />
                          <span>Ceremony PDF</span>
                        </button>
                      </div>
                      <div className="space-y-1.5 text-xs">
                        {ev.podium.map((p, idx) => (
                          <div key={idx} className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-bold w-12 shrink-0">
                                {p.placement === 1 ? '🥇 1st' : p.placement === 2 ? '🥈 2nd' : '🥉 3rd'}
                              </span>
                              <span className="font-bold text-slate-900 dark:text-white truncate">
                                {p.isUnnamed ? p.teamName : p.athleteName}
                              </span>
                              <span className="text-[11px] text-slate-500 truncate">
                                {p.isUnnamed ? (p.teamCode ? `(${p.teamCode})` : '') : `(${p.teamName})`}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                              {p.mark !== '-' ? p.mark : `+${p.points} pts`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Main Reports Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">

            {/* 1. Overall Championship Shield Standings */}
            <div className="k-card p-5 flex flex-col justify-between hover:border-blue-500/40 transition-colors">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400">
                    <Trophy className="w-5 h-5" />
                  </div>
                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
                    Championship
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                  Overall Championship Aggregate Shield
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                  The grand aggregate leaderboard combining points across all sporting disciplines. Includes official podium finishes, medal counts, and signature blocks.
                </p>
              </div>
              <div className="flex items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => exportOverallShieldPDF({ logData, settings, sports: sports || [] })}
                  className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Printable PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportOverallShieldCSV({ logData, sports: sports || [] })}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                  title="Download CSV / Excel"
                >
                  <Table className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>

            {/* 2. Sport-by-Sport Standings & Medal Tables (Sport-Intelligent!) */}
            <div className="k-card p-5 flex flex-col justify-between hover:border-blue-500/40 transition-colors">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400">
                    <Table className="w-5 h-5" />
                  </div>
                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
                    {isPlacementOnly ? 'Medal Tables' : 'Sport-Intelligent'}
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                  {isPlacementOnly
                    ? 'Official Sport Medal & Placement Standings'
                    : hasPlacementSports
                      ? 'Official Sport Standings & Medal Tables'
                      : 'Official Sport Standings & Logs'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                  {isPlacementOnly
                    ? 'Placement-intelligent tables by sport showing Events Contested, Gold (1st), Silver (2nd), Bronze (3rd), Total Medals, and Standings Points.'
                    : hasPlacementSports
                      ? 'Automatically formats Medal & Placement tables (Gold/Silver/Bronze) for placement sports and League Tables for match sports.'
                      : 'Complete standings tables adapted to each sport scoring system (Standard League, Sets & Games, Bonus Points, or Net Run Rate).'}
                </p>
              </div>
              <div className="flex items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => exportSportStandingsPDF({ sportsWithStandings: allSportsStandings || [], settings })}
                  className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Printable PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportSportStandingsCSV({ sportsWithStandings: allSportsStandings || [] })}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                  title="Download CSV / Excel"
                >
                  <Table className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>

            {/* 3A. Official Event Results & Podium Summary Ledger (1-row-per-event compact podium report for placement sports) */}
            {(hasPlacementSports || !hasMatchSports) && (
              <div className="k-card p-5 flex flex-col justify-between hover:border-blue-500/40 transition-colors">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400">
                      <Calendar className="w-5 h-5" />
                    </div>
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
                      Race-by-Race Podiums
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                    Official Event Results &amp; Podium Summary
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                    Compact chronological ledger of every completed race and field event showing Event, Category, 1st (Gold), 2nd (Silver), 3rd (Bronze), 4th Place, and points awarded.
                  </p>
                </div>
                <div className="flex items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => exportPlacementResultsLedgerPDF({ events: athleticsEvents || [], settings, filterSport: selectedSport })}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Printable PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportPlacementResultsLedgerCSV({ events: athleticsEvents || [], filterSport: selectedSport })}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                    title="Download CSV / Excel"
                  >
                    <Table className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>
            )}

            {/* 3B. Detailed Athletics & Aquatics Meet Results Bulletin */}
            {(hasPlacementSports || !hasMatchSports) && (
              <div className="k-card p-5 flex flex-col justify-between hover:border-blue-500/40 transition-colors">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400">
                      <Award className="w-5 h-5" />
                    </div>
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
                      Detailed Meet Bulletin
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                    Athletics &amp; Aquatics Event Breakdown Bulletin
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                    Expanded event-by-event bulletin listing every placement entry, winning stopwatch times or distances (when recorded), and house/team points per event.
                  </p>
                </div>
                <div className="flex items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => exportAthleticsMeetPDF({ events: athleticsEvents || [], settings })}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Printable PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportAthleticsMeetCSV({ events: athleticsEvents || [] })}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                    title="Download CSV / Excel"
                  >
                    <Table className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>
            )}

            {/* 4. Match Fixtures & Official Schedule Dossier (only shown when match sports / fixtures exist) */}
            {!isPlacementOnly && (
              <div className="k-card p-5 flex flex-col justify-between hover:border-blue-500/40 transition-colors">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400">
                      <Calendar className="w-5 h-5" />
                    </div>
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
                      Match Center
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                    Match Fixtures &amp; Official Results Ledger
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                    Chronological log of every head-to-head fixture, round, scheduled time, court/venue, recorded final score, and match status.
                  </p>
                </div>
                <div className="flex items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => exportMatchResultsPDF({ fixtures: matchFixtures, settings, filterSport: selectedSport })}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Printable PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportMatchResultsCSV({ fixtures: matchFixtures })}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                    title="Download CSV / Excel"
                  >
                    <Table className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>
            )}

            {/* 5. Top Scorers & Individual Honors (only shown when match sports exist) */}
            {!isPlacementOnly && (
              <div className="k-card p-5 flex flex-col justify-between hover:border-blue-500/40 transition-colors">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="p-2.5 rounded-xl bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400">
                      <Sparkles className="w-5 h-5" />
                    </div>
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
                      Player Honors
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                    Golden Boot &amp; Top Scorers Honors
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                    Leaderboard of top individual goal and point scorers, jersey numbers, and team contributions across competitive match fixtures.
                  </p>
                </div>
                <div className="flex items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => exportTopScorersPDF({ scorers: analyticsData?.topScorers || [], settings })}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Printable PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportTopScorersCSV({ scorers: analyticsData?.topScorers || [] })}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                    title="Download CSV / Excel"
                  >
                    <Table className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>
            )}

            {/* 6. Scorekeeper Audit Trail */}
            {(!isPlacementOnly || (auditLogs && auditLogs.length > 0)) && (
              <div className="k-card p-5 flex flex-col justify-between hover:border-blue-500/40 transition-colors">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      <Clock className="w-5 h-5" />
                    </div>
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
                      Compliance
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                    Scorekeeper &amp; Adjudication Audit Log
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                    Full transparency audit log recording exact timestamps, referee/scorekeeper identities, and score corrections made during the tournament.
                  </p>
                </div>
                <div className="flex items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => exportAuditTrailCSV({ logs: auditLogs || [] })}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    <Table className="w-3.5 h-3.5" />
                    <span>Download Audit Trail (CSV / Excel)</span>
                  </button>
                </div>
              </div>
            )}

          </div>

          {/* 7. Personalized School Delegation Report Card */}
          <div className="k-card p-6 bg-gradient-to-r from-slate-50 via-white to-blue-50/30 dark:from-slate-900 dark:via-slate-900 dark:to-blue-950/20 border-blue-200/60 dark:border-blue-900/40">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Individual School / House Delegation Performance Pack
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl">
                  {isPlacementOnly
                    ? 'Generate a personalized Delegation Dossier PDF for a school or house, including all individual medal winners, event marks, and podium finishes.'
                    : 'Generate a personalized Delegation Dossier PDF for a visiting school or house, covering individual medal winners, podium finishes, and contested fixtures.'}
                </p>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <select
                  value={selectedTeamCode}
                  onChange={(e) => setSelectedTeamCode(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">-- Choose School / Team --</option>
                  {teams?.map(t => (
                    <option key={t.id || t.code} value={t.code || t.id}>{t.name} ({t.code || t.name})</option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={!selectedTeamCode}
                  onClick={handleDownloadDelegation}
                  className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-xs transition-colors cursor-pointer shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Generate Dossier</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: CUSTOM REPORTS & SAVED FORMATS                                */}
      {/* ===================================================================== */}
      {activeMainTab === 'custom' && (
        <div className="space-y-6">
          {/* Category Pills & Search Toolbar */}
          <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">

            {/* Category Pills */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {[
                { id: 'all', label: 'All Formats', count: reportTemplates.length },
                { id: 'favorites', label: 'Starred Favorites', count: favoritesCount, isStar: true },
                { id: 'gala', label: 'Galas & Heats' },
                { id: 'athletics', label: 'Track & Field' },
                { id: 'fixtures', label: 'Matches & Fixtures' },
                { id: 'awards', label: 'Awards & Medals' },
                { id: 'dossier', label: 'Dossiers' },
                { id: 'custom', label: 'Other Custom' }
              ].map((cat) => {
                const isSelected = templateCategoryFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setTemplateCategoryFilter(cat.id)}
                    className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${isSelected
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                  >
                    {cat.isStar && <Star className={`w-3 h-3 ${isSelected ? 'fill-white' : 'text-amber-500 fill-amber-500'}`} />}
                    <span>{cat.label}</span>
                    {cat.count !== undefined && (
                      <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${isSelected ? 'bg-blue-700 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                        }`}>
                        {cat.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Search Input */}
            <div className="relative min-w-[240px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={templateSearchQuery}
                onChange={(e) => setTemplateSearchQuery(e.target.value)}
                placeholder="Search custom formats..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* Templates Grid */}
          {templatesLoading ? (
            <div className="p-12 text-center text-slate-400 flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-6 h-6 animate-spin text-blue-500" />
              <span className="text-xs">Loading saved report templates...</span>
            </div>
          ) : filteredTemplates.length === 0 ? (
            <div className="k-card p-12 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-500 flex items-center justify-center">
                <FileText className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                  No Custom Report Formats Found
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mt-1">
                  {templateSearchQuery || templateCategoryFilter !== 'all'
                    ? 'No templates match your active search or category filter.'
                    : 'Create your own custom report formats with custom columns, custom headers, filters, and printable layouts.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingTemplate(null);
                  setIsBuilderOpen(true);
                }}
                className="mt-2 flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-md transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create New Format</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredTemplates.map((tmpl) => {
                const domainDef = REPORT_DOMAINS.find(d => d.id === tmpl.data_source);
                const cols = tmpl.config?.columns || [];
                const isExporting = exportingTemplateId === tmpl.id;

                return (
                  <div
                    key={tmpl.id}
                    className="k-card p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-col justify-between hover:shadow-lg hover:border-blue-400 dark:hover:border-blue-500/50 transition-all group"
                  >
                    <div className="space-y-3">
                      {/* Top Bar with Favorite & Badges */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800">
                            {tmpl.category || 'custom'}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {tmpl.orientation === 'landscape' ? 'Landscape (A4)' : 'Portrait (A4)'}
                          </span>
                        </div>

                        <button
                          type="button"
                          title={tmpl.is_favorite ? 'Starred Favorite' : 'Mark as Favorite'}
                          onClick={() => handleToggleFavorite(tmpl)}
                          className="p-1 text-slate-400 hover:text-amber-500 transition-colors"
                        >
                          <Star className={`w-4 h-4 ${tmpl.is_favorite ? 'text-amber-500 fill-amber-500' : ''}`} />
                        </button>
                      </div>

                      {/* Title & Description */}
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                          {tmpl.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                          {tmpl.description || tmpl.config?.subtitle || 'Customized printable protocol format.'}
                        </p>
                      </div>

                      {/* Metadata Tags */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-slate-600 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800/80">
                          <Table className="w-3 h-3 text-slate-400" />
                          {cols.length} Columns
                        </span>
                        {tmpl.config?.groupBy && tmpl.config.groupBy !== 'none' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300">
                            <Layers className="w-3 h-3 text-indigo-500" />
                            Grouped
                          </span>
                        )}
                        {tmpl.config?.showSignatureBlock && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                            Signatures
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Card Action Footer */}
                    <div className="pt-4 mt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isExporting}
                          onClick={() => handleRunTemplatePDF(tmpl)}
                          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-blue-600 hover:bg-blue-500 text-white shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isExporting ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>Printable PDF</span>
                        </button>

                        <button
                          type="button"
                          disabled={isExporting}
                          onClick={() => handleRunTemplateCSV(tmpl)}
                          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Table className="w-3.5 h-3.5 text-emerald-500" />
                          <span>CSV Export</span>
                        </button>
                      </div>

                      {/* Secondary Tools: Edit, Duplicate, Delete */}
                      <div className="flex items-center justify-between text-xs pt-1 text-slate-400">
                        <span className="text-[10px] text-slate-400">
                          {domainDef?.label?.split(' ')[0] || 'Custom'}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            title="Edit Format"
                            onClick={() => handleEditTemplate(tmpl)}
                            className="p-1.5 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-950/30 rounded-lg transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Duplicate Template"
                            onClick={() => handleDuplicateTemplate(tmpl)}
                            className="p-1.5 hover:text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 rounded-lg transition-colors cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Delete Template"
                            onClick={() => handleDeleteTemplate(tmpl.id)}
                            className="p-1.5 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Custom Report Builder Modal */}
      <CustomReportBuilderModal
        isOpen={isBuilderOpen}
        onClose={() => {
          setIsBuilderOpen(false);
          setEditingTemplate(null);
        }}
        onSaved={() => {
          refetchTemplates();
        }}
        initialTemplate={editingTemplate}
        sports={sports || []}
        teams={teams || []}
        settings={settings || {}}
        localData={{
          athleticsEvents: athleticsEvents || [],
          matchFixtures: matchFixtures || [],
          logLeaderboard: logLeaderboard || [],
          teams: teams || []
        }}
      />

    </div>
  );
}
