import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { superadminApi } from '../../api.js';
import { useToast } from '../../contexts/ToastContext.jsx';
import {
  HeartPulse, Search, CheckCircle2, AlertTriangle, Clock, Archive,
  Users, StickyNote, Plus, Trash2, X, Lock, Unlock, RefreshCw,
  Calendar, Phone, Mail, Pin, Sparkles, SlidersHorizontal, ArrowUpRight
} from 'lucide-react';

const CRM_STAGES = [
  { value: 'lead', label: 'Lead' },
  { value: 'onboarding', label: 'Onboarding' },
  { value: 'active_client', label: 'Active Client' },
  { value: 'renewal_due', label: 'Renewal Due' },
  { value: 'at_risk', label: 'At-Risk' },
  { value: 'off_season', label: 'Off-Season' },
  { value: 'churned', label: 'Churned' }
];

const SCHOOL_TYPES = [
  { value: 'primary', label: 'Primary School' },
  { value: 'high_school', label: 'High School' },
  { value: 'combined', label: 'Combined School' },
  { value: 'district', label: 'District / Association' },
  { value: 'club', label: 'Club / Academy' }
];

const CONTACT_ROLES = [
  'Sports Director',
  'Bursar / Finance',
  'Headmaster / Principal',
  'IT Coordinator',
  'Scorekeeper Lead',
  'Other'
];

const NOTE_CATEGORIES = [
  { value: 'general', label: 'General' },
  { value: 'renewal', label: 'Renewal' },
  { value: 'onboarding', label: 'Onboarding' },
  { value: 'support', label: 'Support' },
  { value: 'billing', label: 'Billing' }
];

function HealthBadge({ score, tier }) {
  const styles = {
    healthy: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    attention: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    at_risk: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    off_season: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    dormant: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700'
  };
  const labels = {
    healthy: 'Healthy',
    attention: 'Needs Attention',
    at_risk: 'At-Risk',
    off_season: 'Off-Season',
    dormant: 'Dormant'
  };
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black border ${styles[tier] || styles.attention}`}>
      <span>{score}/100</span>
      <span className="opacity-75">· {labels[tier] || tier}</span>
    </span>
  );
}

export default function SchoolCrmTab() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState('all');
  const [selectedTenantId, setSelectedTenantId] = useState(null);
  const [drawerTab, setDrawerTab] = useState('overview'); // 'overview' | 'contacts' | 'notes' | 'seasons'

  // Contact form
  const [contactForm, setContactForm] = useState({
    name: '',
    role: 'Sports Director',
    email: '',
    phone: '',
    is_primary: false,
    notes: ''
  });

  // Note form
  const [noteForm, setNoteForm] = useState({
    category: 'renewal',
    content: '',
    follow_up_date: '',
    is_pinned: false
  });

  // Rollover form inside drawer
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

  const { data: overview, isLoading, refetch } = useQuery({
    queryKey: ['superadmin_crm_overview'],
    queryFn: () => superadminApi.getCrmOverview().then((r) => r.data)
  });

  const { data: detail, isLoading: loadingDetail } = useQuery({
    queryKey: ['superadmin_tenant_crm', selectedTenantId],
    queryFn: () => superadminApi.getTenantCrm(selectedTenantId).then((r) => r.data),
    enabled: Boolean(selectedTenantId)
  });

  const updateCrmMutation = useMutation({
    mutationFn: ({ id, data }) => superadminApi.updateTenantCrm(id, data).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_crm_overview'] });
      queryClient.invalidateQueries({ queryKey: ['superadmin_tenant_crm', selectedTenantId] });
      queryClient.invalidateQueries({ queryKey: ['superadmin_tenants'] });
      showToast('School CRM profile updated!', 'success');
    },
    onError: (err) => showToast(err.response?.data?.error || 'Update failed', 'error')
  });

  const archiveModeMutation = useMutation({
    mutationFn: ({ id, archive_mode }) => superadminApi.setTenantArchiveMode(id, archive_mode).then((r) => r.data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_crm_overview'] });
      queryClient.invalidateQueries({ queryKey: ['superadmin_tenant_crm', selectedTenantId] });
      queryClient.invalidateQueries({ queryKey: ['superadmin_tenants'] });
      showToast(res.archive_mode ? 'Off-Season Archive Mode enabled' : 'Off-Season Archive Mode disabled', 'success');
    }
  });

  const addContactMutation = useMutation({
    mutationFn: ({ id, data }) => superadminApi.addTenantContact(id, data).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_tenant_crm', selectedTenantId] });
      queryClient.invalidateQueries({ queryKey: ['superadmin_crm_overview'] });
      showToast('School contact added!', 'success');
      setContactForm({ name: '', role: 'Sports Director', email: '', phone: '', is_primary: false, notes: '' });
    },
    onError: (err) => showToast(err.response?.data?.error || 'Failed to add contact', 'error')
  });

  const deleteContactMutation = useMutation({
    mutationFn: ({ id, contactId }) => superadminApi.deleteTenantContact(id, contactId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_tenant_crm', selectedTenantId] });
      queryClient.invalidateQueries({ queryKey: ['superadmin_crm_overview'] });
      showToast('Contact removed', 'success');
    }
  });

  const addNoteMutation = useMutation({
    mutationFn: ({ id, data }) => superadminApi.addTenantNote(id, data).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_tenant_crm', selectedTenantId] });
      queryClient.invalidateQueries({ queryKey: ['superadmin_crm_overview'] });
      showToast('CRM note saved!', 'success');
      setNoteForm({ category: 'renewal', content: '', follow_up_date: '', is_pinned: false });
    },
    onError: (err) => showToast(err.response?.data?.error || 'Failed to save note', 'error')
  });

  const deleteNoteMutation = useMutation({
    mutationFn: ({ id, noteId }) => superadminApi.deleteTenantNote(id, noteId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_tenant_crm', selectedTenantId] });
      queryClient.invalidateQueries({ queryKey: ['superadmin_crm_overview'] });
      showToast('Note deleted', 'success');
    }
  });

  const rolloverMutation = useMutation({
    mutationFn: ({ id, data }) => superadminApi.rolloverTenantSeason(id, data).then((r) => r.data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_tenant_crm', selectedTenantId] });
      queryClient.invalidateQueries({ queryKey: ['superadmin_crm_overview'] });
      queryClient.invalidateQueries({ queryKey: ['superadmin_tenants'] });
      showToast(res.message || 'Season rolled over!', 'success');
    },
    onError: (err) => showToast(err.response?.data?.error || 'Season rollover failed', 'error')
  });

  const summary = overview?.summary || {};
  const schools = overview?.schools || [];

  const filteredSchools = schools.filter((s) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (s.name || '').toLowerCase().includes(q) ||
      (s.slug || '').toLowerCase().includes(q) ||
      (s.province_region || '').toLowerCase().includes(q) ||
      (s.creator_email || '').toLowerCase().includes(q);
    const matchesTier =
      tierFilter === 'all' ||
      (tierFilter === 'renewing'
        ? ['critical_7d', 'upcoming_30d', 'expired'].includes(s.health?.renewal_urgency)
        : s.health?.health_tier === tierFilter);
    return matchesSearch && matchesTier;
  });

  if (isLoading) {
    return (
      <div className="py-16 text-center text-slate-400 flex items-center justify-center gap-2 text-sm">
        <RefreshCw className="w-5 h-5 animate-spin" /> Calculating live school health &amp; onboarding scores...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70">
          <div className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">Avg Health Score</div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">{summary.avg_health_score ?? 0}<span className="text-xs font-semibold text-slate-400">/100</span></div>
        </div>
        <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50">
          <div className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Healthy Schools</div>
          <div className="text-2xl font-black text-emerald-700 dark:text-emerald-300 mt-1">{summary.healthy_count ?? 0}</div>
        </div>
        <div className="p-4 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50">
          <div className="text-[11px] font-bold uppercase text-rose-700 dark:text-rose-300">At-Risk / Attention</div>
          <div className="text-2xl font-black text-rose-700 dark:text-rose-300 mt-1">
            {(summary.at_risk_count ?? 0) + (summary.attention_count ?? 0)}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/50">
          <div className="text-[11px] font-bold uppercase text-indigo-700 dark:text-indigo-300">Off-Season Archived</div>
          <div className="text-2xl font-black text-indigo-700 dark:text-indigo-300 mt-1">{summary.off_season_count ?? 0}</div>
        </div>
        <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50">
          <div className="text-[11px] font-bold uppercase text-amber-700 dark:text-amber-300">Avg Onboarding</div>
          <div className="text-2xl font-black text-amber-700 dark:text-amber-300 mt-1">{summary.avg_onboarding_percent ?? 0}%</div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search school name, slug, region, or email..."
            className="w-full pl-10 pr-4 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
          />
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'all', label: `All (${schools.length})` },
            { id: 'healthy', label: `Healthy (${summary.healthy_count ?? 0})` },
            { id: 'attention', label: `Attention (${summary.attention_count ?? 0})` },
            { id: 'at_risk', label: `At-Risk (${summary.at_risk_count ?? 0})` },
            { id: 'off_season', label: `Off-Season (${summary.off_season_count ?? 0})` },
            { id: 'renewing', label: `Renewing / Expired (${(summary.renewing_30d_count ?? 0) + (summary.expired_count ?? 0)})` }
          ].map((pill) => (
            <button
              key={pill.id}
              onClick={() => setTierFilter(pill.id)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                tierFilter === pill.id
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {pill.label}
            </button>
          ))}
          <button
            onClick={() => refetch()}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-purple-600 cursor-pointer"
            title="Refresh Health Scores"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* School CRM Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase text-slate-500 dark:text-slate-400 font-bold">
              <tr>
                <th className="px-4 py-3 text-left">School / Season</th>
                <th className="px-4 py-3 text-left">Health Score</th>
                <th className="px-4 py-3 text-left">Onboarding Readiness</th>
                <th className="px-4 py-3 text-left">CRM Stage</th>
                <th className="px-4 py-3 text-left">Contacts &amp; Notes</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredSchools.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    No schools match the selected filter.
                  </td>
                </tr>
              ) : (
                filteredSchools.map((s) => {
                  const h = s.health;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-black text-slate-900 dark:text-white text-sm flex items-center gap-1.5">
                          <span>{s.name}</span>
                          {s.archive_mode && (
                            <span className="px-1.5 py-0.5 text-[9px] font-black uppercase rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">
                              Archived
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {s.current_season_name || s.event_title} · <span className="font-mono">/{s.slug}</span>
                        </div>
                        {s.province_region && (
                          <div className="text-[10px] text-slate-400">{s.province_region}</div>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        <HealthBadge score={h.health_score} tier={h.health_tier} />
                        <div className="text-[10px] text-slate-400 mt-1">
                          {h.days_remaining !== null
                            ? h.days_remaining > 0
                              ? `${h.days_remaining}d left on license`
                              : 'License expired'
                            : 'No expiry set'}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <div className="w-24 h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                h.onboarding.percent === 100
                                  ? 'bg-emerald-500'
                                  : h.onboarding.percent >= 50
                                    ? 'bg-amber-500'
                                    : 'bg-rose-500'
                              }`}
                              style={{ width: `${h.onboarding.percent}%` }}
                            />
                          </div>
                          <span className="font-bold text-slate-700 dark:text-slate-200">
                            {h.onboarding.completed_count}/{h.onboarding.total_count}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {s.teams_count} teams · {s.sports_count} sports · {s.fixtures_count} fixtures
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <select
                          value={s.crm_stage || 'active_client'}
                          onChange={(e) =>
                            updateCrmMutation.mutate({ id: s.id, data: { crm_stage: e.target.value } })
                          }
                          className="px-2.5 py-1 text-[11px] font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 cursor-pointer"
                        >
                          {CRM_STAGES.map((st) => (
                            <option key={st.value} value={st.value}>{st.label}</option>
                          ))}
                        </select>
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300 font-semibold">
                          <span className="inline-flex items-center gap-1" title="School Contacts">
                            <Users className="w-3.5 h-3.5 text-purple-500" /> {s.contacts_count || 0}
                          </span>
                          <span className="inline-flex items-center gap-1" title="CRM Notes">
                            <StickyNote className="w-3.5 h-3.5 text-amber-500" /> {s.notes_count || 0}
                          </span>
                          <span className="inline-flex items-center gap-1" title="Seasons">
                            <Archive className="w-3.5 h-3.5 text-indigo-500" /> {s.seasons_count || 1}
                          </span>
                        </div>
                        {s.next_follow_up && (
                          <div className="text-[10px] text-amber-600 dark:text-amber-400 font-bold mt-0.5 flex items-center gap-1">
                            <Clock className="w-3 h-3" /> Follow-up: {new Date(s.next_follow_up).toLocaleDateString()}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() =>
                              archiveModeMutation.mutate({ id: s.id, archive_mode: !s.archive_mode })
                            }
                            className={`p-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                              s.archive_mode
                                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-indigo-600'
                            }`}
                            title={s.archive_mode ? 'Disable Off-Season Archive Mode' : 'Enable Off-Season Archive Mode'}
                          >
                            {s.archive_mode ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                          </button>

                          <button
                            onClick={() => {
                              setSelectedTenantId(s.id);
                              setDrawerTab('overview');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-[11px] transition-colors cursor-pointer inline-flex items-center gap-1"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span>Manage CRM</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CRM & SEASON MANAGEMENT MODAL / DRAWER */}
      {selectedTenantId && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-end">
          <div className="bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 w-full max-w-2xl h-full flex flex-col shadow-2xl">
            {/* Drawer Header */}
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <span>{detail?.school?.name || 'Loading School...'}</span>
                  {detail?.health && (
                    <HealthBadge score={detail.health.health_score} tier={detail.health.health_tier} />
                  )}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  School CRM Profile, Onboarding Checklist, Contacts &amp; Season Rollover
                </p>
              </div>
              <button
                onClick={() => setSelectedTenantId(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Tabs */}
            <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
              {[
                { id: 'overview', label: 'Onboarding & Profile', icon: HeartPulse },
                { id: 'contacts', label: `Contacts (${detail?.contacts?.length || 0})`, icon: Users },
                { id: 'notes', label: `Notes (${detail?.notes?.length || 0})`, icon: StickyNote },
                { id: 'seasons', label: `Seasons & Rollover (${detail?.seasons?.length || 0})`, icon: Archive }
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    onClick={() => setDrawerTab(t.id)}
                    className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                      drawerTab === t.id
                        ? 'border-purple-600 text-purple-600 dark:text-purple-400'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {loadingDetail || !detail ? (
                <div className="py-12 text-center text-slate-400 text-xs">Loading school CRM data...</div>
              ) : (
                <>
                  {/* SUB-TAB 1: ONBOARDING & PROFILE */}
                  {drawerTab === 'overview' && (
                    <div className="space-y-5">
                      {/* Onboarding Readiness Checklist */}
                      <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 rounded-2xl p-4">
                        <div className="flex items-center justify-between mb-3">
                          <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                            Onboarding Readiness Checklist
                          </h4>
                          <span className="text-xs font-black text-purple-600 dark:text-purple-400">
                            {detail.health.onboarding.percent}% Complete
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {detail.health.onboarding.steps.map((step) => (
                            <div
                              key={step.key}
                              className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border ${
                                step.done
                                  ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-200'
                                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500'
                              }`}
                            >
                              {step.done ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                              ) : (
                                <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                              )}
                              <span>{step.label}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Health Score Breakdown */}
                      <div className="grid grid-cols-4 gap-2 text-center">
                        {[
                          { label: 'Onboarding', val: detail.health.score_breakdown.onboarding },
                          { label: 'Billing', val: detail.health.score_breakdown.billing },
                          { label: 'Engagement', val: detail.health.score_breakdown.engagement },
                          { label: 'Recency', val: detail.health.score_breakdown.recency }
                        ].map((b) => (
                          <div key={b.label} className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
                            <div className="text-[10px] font-bold uppercase text-slate-400">{b.label}</div>
                            <div className="text-lg font-black text-slate-900 dark:text-white mt-0.5">{b.val}<span className="text-[10px] text-slate-400">/25</span></div>
                          </div>
                        ))}
                      </div>

                      {/* CRM Metadata Fields */}
                      <div className="bg-white dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-3">
                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
                          School Classification &amp; Off-Season Control
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                            <label className="block text-[11px] font-bold text-slate-500 mb-1">CRM Stage</label>
                            <select
                              value={detail.school.crm_stage || 'active_client'}
                              onChange={(e) =>
                                updateCrmMutation.mutate({ id: detail.school.id, data: { crm_stage: e.target.value } })
                              }
                              className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            >
                              {CRM_STAGES.map((st) => (
                                <option key={st.value} value={st.value}>{st.label}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-500 mb-1">School Type</label>
                            <select
                              value={detail.school.school_type || 'high_school'}
                              onChange={(e) =>
                                updateCrmMutation.mutate({ id: detail.school.id, data: { school_type: e.target.value } })
                              }
                              className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            >
                              {SCHOOL_TYPES.map((st) => (
                                <option key={st.value} value={st.value}>{st.label}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-500 mb-1">Province / Region</label>
                            <input
                              type="text"
                              defaultValue={detail.school.province_region || ''}
                              onBlur={(e) =>
                                updateCrmMutation.mutate({
                                  id: detail.school.id,
                                  data: { province_region: e.target.value }
                                })
                              }
                              placeholder="e.g. Harare / Bulawayo"
                              className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                          <div>
                            <div className="text-xs font-bold text-slate-800 dark:text-slate-200">Off-Season Archive (Read-Only) Mode</div>
                            <div className="text-[11px] text-slate-500">Keeps past scores viewable while locking edits during school holidays.</div>
                          </div>
                          <button
                            onClick={() =>
                              archiveModeMutation.mutate({
                                id: detail.school.id,
                                archive_mode: !detail.school.archive_mode
                              })
                            }
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-all ${
                              detail.school.archive_mode
                                ? 'bg-amber-500 text-white hover:bg-amber-400'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200'
                            }`}
                          >
                            {detail.school.archive_mode ? 'Archive Mode ON' : 'Enable Archive Mode'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* SUB-TAB 2: CONTACTS */}
                  {drawerTab === 'contacts' && (
                    <div className="space-y-4">
                      <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-3">
                        <h4 className="text-xs font-black uppercase text-slate-600 dark:text-slate-300">Add School Stakeholder</h4>
                        <div className="grid grid-cols-2 gap-2.5">
                          <input
                            type="text"
                            placeholder="Full Name *"
                            value={contactForm.name}
                            onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
                            className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                          <select
                            value={contactForm.role}
                            onChange={(e) => setContactForm({ ...contactForm, role: e.target.value })}
                            className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          >
                            {CONTACT_ROLES.map((r) => (
                              <option key={r} value={r}>{r}</option>
                            ))}
                          </select>
                          <input
                            type="email"
                            placeholder="Email Address"
                            value={contactForm.email}
                            onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
                            className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                          <input
                            type="text"
                            placeholder="Phone / WhatsApp"
                            value={contactForm.phone}
                            onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })}
                            className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={contactForm.is_primary}
                              onChange={(e) => setContactForm({ ...contactForm, is_primary: e.target.checked })}
                            />
                            <span>Primary school contact</span>
                          </label>
                          <button
                            onClick={() => addContactMutation.mutate({ id: detail.school.id, data: contactForm })}
                            disabled={!contactForm.name.trim() || addContactMutation.isPending}
                            className="px-4 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                          >
                            <Plus className="w-3.5 h-3.5" /> Add Contact
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {detail.contacts.length === 0 ? (
                          <div className="text-center py-8 text-xs text-slate-400">
                            No stakeholders added yet. Add the Sports Director and Bursar so your team has quick access.
                          </div>
                        ) : (
                          detail.contacts.map((c) => (
                            <div
                              key={c.id}
                              className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50"
                            >
                              <div>
                                <div className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-2">
                                  <span>{c.name}</span>
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                                    {c.role}
                                  </span>
                                  {c.is_primary && (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300">
                                      Primary
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-3 mt-1 text-[11px] text-slate-500">
                                  {c.email && (
                                    <span className="inline-flex items-center gap-1"><Mail className="w-3 h-3" /> {c.email}</span>
                                  )}
                                  {c.phone && (
                                    <span className="inline-flex items-center gap-1"><Phone className="w-3 h-3" /> {c.phone}</span>
                                  )}
                                </div>
                              </div>
                              <button
                                onClick={() => deleteContactMutation.mutate({ id: detail.school.id, contactId: c.id })}
                                className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {/* SUB-TAB 3: CRM NOTES */}
                  {drawerTab === 'notes' && (
                    <div className="space-y-4">
                      <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-3">
                        <h4 className="text-xs font-black uppercase text-slate-600 dark:text-slate-300">Log Internal Note / Follow-Up</h4>
                        <div className="grid grid-cols-2 gap-2.5">
                          <select
                            value={noteForm.category}
                            onChange={(e) => setNoteForm({ ...noteForm, category: e.target.value })}
                            className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          >
                            {NOTE_CATEGORIES.map((c) => (
                              <option key={c.value} value={c.value}>{c.label}</option>
                            ))}
                          </select>
                          <input
                            type="date"
                            value={noteForm.follow_up_date}
                            onChange={(e) => setNoteForm({ ...noteForm, follow_up_date: e.target.value })}
                            className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            title="Optional follow-up reminder date"
                          />
                        </div>
                        <textarea
                          rows={2}
                          placeholder="e.g. Bursar confirmed Term 1 2027 renewal transfer for next Tuesday..."
                          value={noteForm.content}
                          onChange={(e) => setNoteForm({ ...noteForm, content: e.target.value })}
                          className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                        <div className="flex items-center justify-between">
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={noteForm.is_pinned}
                              onChange={(e) => setNoteForm({ ...noteForm, is_pinned: e.target.checked })}
                            />
                            <span>Pin note to top</span>
                          </label>
                          <button
                            onClick={() => addNoteMutation.mutate({ id: detail.school.id, data: noteForm })}
                            disabled={!noteForm.content.trim() || addNoteMutation.isPending}
                            className="px-4 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            Save Note
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {detail.notes.length === 0 ? (
                          <div className="text-center py-8 text-xs text-slate-400">No internal CRM notes logged yet.</div>
                        ) : (
                          detail.notes.map((n) => (
                            <div
                              key={n.id}
                              className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50"
                            >
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <div className="flex items-center gap-2">
                                  {n.is_pinned && <Pin className="w-3.5 h-3.5 text-amber-500" />}
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300">
                                    {n.category}
                                  </span>
                                  <span className="text-[11px] text-slate-400">
                                    {n.author_name} · {new Date(n.created_at).toLocaleDateString()}
                                  </span>
                                </div>
                                <button
                                  onClick={() => deleteNoteMutation.mutate({ id: detail.school.id, noteId: n.id })}
                                  className="text-slate-400 hover:text-rose-500 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <p className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap">{n.content}</p>
                              {n.follow_up_date && (
                                <div className="mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                  <Calendar className="w-3 h-3" /> Follow-up: {new Date(n.follow_up_date).toLocaleDateString()}
                                </div>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {/* SUB-TAB 4: SEASONS & ONE-CLICK ROLLOVER */}
                  {drawerTab === 'seasons' && (
                    <div className="space-y-4">
                      <div className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-2xl p-4 space-y-3">
                        <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-200">
                          <Sparkles className="w-4 h-4" />
                          <h4 className="text-xs font-black uppercase">Archive Current Season &amp; Roll Over</h4>
                        </div>
                        <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                          Freezes final standings into an archive, extracts broken athletics records into Hall of Fame, and starts a clean new season keeping all houses, venues, sports, and staff.
                        </p>
                        <div className="grid grid-cols-2 gap-2.5">
                          <input
                            type="text"
                            value={rolloverForm.new_season_name}
                            onChange={(e) => setRolloverForm({ ...rolloverForm, new_season_name: e.target.value })}
                            placeholder="New Season Name (e.g. Term 1 2027)"
                            className="px-3 py-2 text-xs rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900"
                          />
                          <select
                            value={rolloverForm.new_term}
                            onChange={(e) => setRolloverForm({ ...rolloverForm, new_term: e.target.value })}
                            className="px-3 py-2 text-xs rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900"
                          >
                            <option value="Term 1">Term 1</option>
                            <option value="Term 2">Term 2</option>
                            <option value="Term 3">Term 3</option>
                            <option value="Annual">Annual</option>
                          </select>
                        </div>
                        <input
                          type="text"
                          value={rolloverForm.new_event_title}
                          onChange={(e) => setRolloverForm({ ...rolloverForm, new_event_title: e.target.value })}
                          placeholder="Updated Public Event Title"
                          className="w-full px-3 py-2 text-xs rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900"
                        />
                        <div className="flex justify-end">
                          <button
                            onClick={() => {
                              if (window.confirm(`Archive current season for "${detail.school.name}" and roll over to "${rolloverForm.new_season_name}"?`)) {
                                rolloverMutation.mutate({ id: detail.school.id, data: rolloverForm });
                              }
                            }}
                            disabled={rolloverMutation.isPending || !rolloverForm.new_season_name.trim()}
                            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            {rolloverMutation.isPending ? 'Rolling Over...' : 'Archive & Roll Over School'}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <h4 className="text-xs font-black uppercase text-slate-500">Season History ({detail.seasons.length})</h4>
                        {detail.seasons.map((sn) => (
                          <div
                            key={sn.id}
                            className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 flex items-center justify-between"
                          >
                            <div>
                              <div className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-2">
                                <span>{sn.name}</span>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                  sn.is_current
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                    : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                                }`}>
                                  {sn.is_current ? 'Current Active' : 'Archived'}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {sn.term} {sn.year} · {sn.fixtures_count || 0} fixtures · {sn.athletics_count || 0} athletics
                              </div>
                            </div>
                            {sn.summary_snapshot?.champion && (
                              <div className="text-right">
                                <div className="text-[10px] font-bold text-amber-600 dark:text-amber-400">Champion</div>
                                <div className="text-xs font-black text-slate-900 dark:text-white">{sn.summary_snapshot.champion.name}</div>
                              </div>
                            )}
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
