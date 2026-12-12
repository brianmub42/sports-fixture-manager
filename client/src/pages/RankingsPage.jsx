import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { rankingsApi } from '../api.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useToast } from '../contexts/ToastContext.jsx';
import {
  ShieldCheck, Trophy, Lock, RefreshCw, Phone, Mail, CheckCircle2,
  EyeOff, Eye, Building2, Filter, ShieldAlert
} from 'lucide-react';

export default function RankingsPage() {
  const { user, isAuthenticated, isAdmin } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const canView = isAuthenticated && ['superadmin', 'admin', 'selector'].includes(user?.role);
  const canManagePrivacy = isAdmin || user?.role === 'superadmin';

  const [filters, setFilters] = useState({
    discipline: 'all',
    event: 'all',
    age_group: 'all',
    gender: 'all',
    province: 'all',
    year: 'all'
  });

  const { data: meta } = useQuery({
    queryKey: ['rankings_filters'],
    queryFn: () => rankingsApi.getFilters().then((r) => r.data),
    enabled: canView
  });

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['platform_rankings', filters],
    queryFn: () => rankingsApi.getRankings(filters).then((r) => r.data),
    enabled: canView
  });

  const privacyMutation = useMutation({
    mutationFn: (mode) => rankingsApi.updatePrivacy(mode).then((r) => r.data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['rankings_filters'] });
      queryClient.invalidateQueries({ queryKey: ['platform_rankings'] });
      showToast(res.message || 'Safeguarding privacy mode updated!', 'success');
    },
    onError: (err) => showToast(err.response?.data?.error || 'Update failed', 'error')
  });

  const syncMutation = useMutation({
    mutationFn: () => rankingsApi.sync().then((r) => r.data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['rankings_filters'] });
      queryClient.invalidateQueries({ queryKey: ['platform_rankings'] });
      showToast(res.message || 'Rankings synced!', 'success');
    },
    onError: (err) => showToast(err.response?.data?.error || 'Sync failed', 'error')
  });

  const protectMutation = useMutation({
    mutationFn: ({ id, is_athlete_protected }) => rankingsApi.toggleProtect(id, is_athlete_protected),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['platform_rankings'] });
      showToast('Child protection status updated', 'success');
    }
  });

  if (!canView) {
    return (
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-10 text-center max-w-xl mx-auto my-8 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-4">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-black text-gray-900 dark:text-white">Verified Directors &amp; Selectors Only</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 leading-relaxed">
          To protect student athletes, National &amp; Provincial Top Performances are strictly restricted to signed-in paid Sports Directors and approved Association Selectors.
        </p>
      </div>
    );
  }

  const currentPrivacy = meta?.my_school?.rankings_privacy_mode || 'school_only';

  return (
    <div className="space-y-6">
      {/* Safeguarding & Header Banner */}
      <div className="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-6 shadow-xl border border-indigo-500/20">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold uppercase tracking-wider mb-1">
              <ShieldCheck className="w-4 h-4" />
              <span>Private Authenticated Network · Child-Safe Rankings</span>
            </div>
            <h2 className="text-2xl font-black tracking-tight">National &amp; Provincial Top Performances</h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              Benchmark top marks across paid schools by discipline, event, age group, and province. Selectors contact school authorities directly.
            </p>
          </div>

          {canManagePrivacy && (
            <button
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-indigo-500/30 hover:bg-indigo-500/50 border border-indigo-400/40 text-white transition-all cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
              <span>{syncMutation.isPending ? 'Syncing...' : 'Sync School Results'}</span>
            </button>
          )}
        </div>

        {/* School Child Protection Mode Selector */}
        {canManagePrivacy && meta?.my_school && (
          <div className="mt-5 pt-4 border-t border-white/10 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="text-xs text-slate-200">
              <strong className="text-white">Your School's Child Protection Setting ({meta.my_school.name}):</strong>{' '}
              Controls how your athletes appear to other signed-in Sports Directors &amp; Selectors.
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'private', label: 'Private (Opt-Out)' },
                { id: 'school_only', label: 'School-Only (Safest Default)' },
                { id: 'directors_named', label: 'Named (Directors & Selectors)' }
              ].map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => privacyMutation.mutate(opt.id)}
                  disabled={privacyMutation.isPending}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    currentPrivacy === opt.id
                      ? 'bg-emerald-500 text-white shadow'
                      : 'bg-white/10 text-slate-200 hover:bg-white/20'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
        <div className="flex items-center gap-1.5 text-xs font-bold text-gray-500 mb-3">
          <Filter className="w-3.5 h-3.5" /> Filter Top Performances
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <select
            value={filters.discipline}
            onChange={(e) => setFilters({ ...filters, discipline: e.target.value })}
            className="px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
          >
            <option value="all">All Disciplines</option>
            {(meta?.disciplines || []).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>

          <select
            value={filters.event}
            onChange={(e) => setFilters({ ...filters, event: e.target.value })}
            className="px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
          >
            <option value="all">All Events</option>
            {(meta?.events || []).map((ev) => <option key={ev} value={ev}>{ev}</option>)}
          </select>

          <select
            value={filters.age_group}
            onChange={(e) => setFilters({ ...filters, age_group: e.target.value })}
            className="px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
          >
            <option value="all">All Age Groups</option>
            {(meta?.age_groups || []).map((ag) => <option key={ag} value={ag}>{ag}</option>)}
          </select>

          <select
            value={filters.gender}
            onChange={(e) => setFilters({ ...filters, gender: e.target.value })}
            className="px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
          >
            <option value="all">All Genders</option>
            {(meta?.genders || []).map((g) => <option key={g} value={g}>{g}</option>)}
          </select>

          <select
            value={filters.province}
            onChange={(e) => setFilters({ ...filters, province: e.target.value })}
            className="px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
          >
            <option value="all">All Provinces</option>
            {(meta?.provinces || []).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>

          <select
            value={filters.year}
            onChange={(e) => setFilters({ ...filters, year: e.target.value })}
            className="px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
          >
            <option value="all">All Seasons</option>
            {(meta?.years || []).map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>

      {/* Rankings Table */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
        {isLoading ? (
          <div className="py-12 text-center text-xs text-gray-400">Loading authenticated rankings...</div>
        ) : rows.length === 0 ? (
          <div className="py-12 text-center px-4">
            <Trophy className="w-10 h-10 text-amber-400 mx-auto mb-3" />
            <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200">No Approved Performances Match Your Filters</h3>
            <p className="text-xs text-gray-500 mt-1">
              Click <strong>Sync School Results</strong> after logging timed/measured Athletics or Swimming events to populate the leaderboard.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 dark:bg-gray-800/60 text-[10px] uppercase text-gray-500">
                <tr>
                  <th className="px-4 py-3 text-left">#</th>
                  <th className="px-4 py-3 text-left">Discipline &amp; Event</th>
                  <th className="px-4 py-3 text-left">Division</th>
                  <th className="px-4 py-3 text-left">Mark</th>
                  <th className="px-4 py-3 text-left">School &amp; Province</th>
                  <th className="px-4 py-3 text-left">Athlete / Privacy</th>
                  <th className="px-4 py-3 text-right">School Authority Contact</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {rows.map((r, idx) => (
                  <tr
                    key={r.id}
                    className={`hover:bg-gray-50 dark:hover:bg-gray-800/40 ${
                      r.is_own_school ? 'bg-indigo-50/40 dark:bg-indigo-950/20' : ''
                    }`}
                  >
                    <td className="px-4 py-3 font-black text-gray-500">#{idx + 1}</td>
                    <td className="px-4 py-3">
                      <div className="font-black text-gray-900 dark:text-white">{r.canonical_event}</div>
                      <div className="text-[10px] text-gray-500">{r.discipline}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-gray-600 dark:text-gray-300">
                      {r.age_group} · {r.gender}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2.5 py-1 rounded-lg font-black bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
                          {r.display_value}
                        </span>
                        {r.is_verified && (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" title="Verified by Platform Admin" />
                        )}
                      </div>
                      <div className="text-[10px] text-gray-400 mt-0.5">
                        {r.achieved_at ? new Date(r.achieved_at).toLocaleDateString() : r.season_year}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{r.school_name}</span>
                        {r.is_own_school && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                            Your School
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-gray-500">{r.province_region}</div>
                    </td>
                    <td className="px-4 py-3">
                      {r.athlete_display ? (
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-gray-800 dark:text-gray-200">{r.athlete_display}</span>
                          {r.is_own_school && canManagePrivacy && (
                            <button
                              onClick={() => protectMutation.mutate({ id: r.id, is_athlete_protected: !r.is_athlete_protected })}
                              className="p-1 rounded text-gray-400 hover:text-amber-600 cursor-pointer"
                              title={r.is_athlete_protected ? 'Child is Protected (Hidden from others)' : 'Click to protect & hide child name from other schools'}
                            >
                              {r.is_athlete_protected ? <EyeOff className="w-3.5 h-3.5 text-amber-500" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          <ShieldAlert className="w-3 h-3 text-emerald-500" /> Protected · Via School
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="font-bold text-gray-800 dark:text-gray-200">{r.school_authority?.name}</div>
                      <div className="flex items-center justify-end gap-2 mt-0.5 text-[10px]">
                        {r.school_authority?.email && (
                          <a href={`mailto:${r.school_authority.email}`} className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-0.5">
                            <Mail className="w-3 h-3" /> Email
                          </a>
                        )}
                        {r.school_authority?.phone && (
                          <a href={`tel:${r.school_authority.phone}`} className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5">
                            <Phone className="w-3 h-3" /> Call
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
