import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { superadminApi } from '../../api.js';
import { useToast } from '../../contexts/ToastContext.jsx';
import { downloadOfficialReceiptPdf } from '../../utils/bursarAndSeasonPdf.js';
import {
  DollarSign, Megaphone, LifeBuoy, FileDown, Plus, Trash2,
  CheckCircle2, LogIn, Send, RefreshCw, Download, ShieldCheck, AlertTriangle, EyeOff
} from 'lucide-react';

export default function OperationsTab() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState('ledger'); // 'ledger' | 'broadcasts' | 'tickets'

  const [bcForm, setBcForm] = useState({
    title: '',
    message: '',
    target_audience: 'all',
    priority: 'info'
  });
  const [ticketReplies, setTicketReplies] = useState({});

  const { data: ledgerData, isLoading: loadingLedger } = useQuery({
    queryKey: ['superadmin_ledger'],
    queryFn: () => superadminApi.getLedger().then((r) => r.data)
  });

  const { data: broadcasts = [] } = useQuery({
    queryKey: ['superadmin_broadcasts'],
    queryFn: () => superadminApi.getBroadcasts().then((r) => r.data)
  });

  const { data: tickets = [] } = useQuery({
    queryKey: ['superadmin_tickets'],
    queryFn: () => superadminApi.getTickets().then((r) => r.data)
  });

  const { data: rankingsMod = [], refetch: refetchRankingsMod } = useQuery({
    queryKey: ['superadmin_rankings_mod'],
    queryFn: () => superadminApi.getRankingsModeration('all').then((r) => r.data)
  });

  const syncAllRankingsMutation = useMutation({
    mutationFn: () => superadminApi.syncAllRankings().then((r) => r.data),
    onSuccess: (res) => {
      refetchRankingsMod();
      showToast(res.message || 'All rankings rebuilt!', 'success');
    }
  });

  const moderateRankingMutation = useMutation({
    mutationFn: ({ id, data }) => superadminApi.moderateRanking(id, data),
    onSuccess: () => {
      refetchRankingsMod();
      showToast('Ranking moderation updated!', 'success');
    }
  });

  const createBcMutation = useMutation({
    mutationFn: (payload) => superadminApi.createBroadcast(payload).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_broadcasts'] });
      showToast('Platform broadcast published!', 'success');
      setBcForm({ title: '', message: '', target_audience: 'all', priority: 'info' });
    },
    onError: (err) => showToast(err.response?.data?.error || 'Failed to publish broadcast', 'error')
  });

  const toggleBcMutation = useMutation({
    mutationFn: ({ id, is_active }) => superadminApi.toggleBroadcast(id, is_active),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['superadmin_broadcasts'] })
  });

  const deleteBcMutation = useMutation({
    mutationFn: (id) => superadminApi.deleteBroadcast(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_broadcasts'] });
      showToast('Broadcast deleted', 'success');
    }
  });

  const updateTicketMutation = useMutation({
    mutationFn: ({ id, data }) => superadminApi.updateTicket(id, data).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_tickets'] });
      showToast('Support ticket updated!', 'success');
    }
  });

  const handleImpersonate = async (orgId, slug, name) => {
    try {
      const res = await superadminApi.impersonateTenant(orgId);
      if (res.data?.token) {
        localStorage.setItem('token', res.data.token);
        localStorage.setItem('organization_slug', slug);
        showToast(`Entering "${name}" workspace...`, 'success');
        window.location.href = `/?workspace=${slug}`;
      }
    } catch (err) {
      showToast(err.response?.data?.error || 'Impersonation failed', 'error');
    }
  };

  const exportLedgerCsv = () => {
    const entries = ledgerData?.entries || [];
    const rows = [
      ['Receipt Number', 'School', 'Cycle', 'Amount (USD)', 'Days', 'Method', 'Reference', 'Paid At'],
      ...entries.map((e) => [
        e.receipt_number,
        `"${String(e.school_name || '').replace(/"/g, '""')}"`,
        e.billing_cycle,
        Number(e.amount_usd || 0).toFixed(2),
        e.duration_days,
        e.payment_method,
        e.payment_reference || '',
        new Date(e.paid_at).toISOString()
      ])
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fixturegrid-revenue-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const summary = ledgerData?.summary || {};
  const openTicketsCount = tickets.filter((t) => t.status !== 'resolved').length;

  return (
    <div className="space-y-5">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'ledger', label: 'Revenue & Receipts Ledger', icon: DollarSign },
          { id: 'broadcasts', label: `Broadcast Center (${broadcasts.filter((b) => b.is_active).length})`, icon: Megaphone },
          { id: 'tickets', label: `Support Queue (${openTicketsCount} Open)`, icon: LifeBuoy },
          { id: 'rankings', label: `Rankings Moderation (${rankingsMod.filter((r) => r.moderation_status === 'flagged').length} Flagged)`, icon: ShieldCheck }
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-all ${
                active
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Icon size={14} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: REVENUE LEDGER */}
      {subTab === 'ledger' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50">
              <div className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Total Collected</div>
              <div className="text-2xl font-black text-emerald-700 dark:text-emerald-300 mt-1">
                {summary.currency_symbol || '$'}{Number(summary.total_revenue_usd || 0).toLocaleString()}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50">
              <div className="text-[11px] font-bold uppercase text-amber-700 dark:text-amber-300">Pending POP Pipeline</div>
              <div className="text-2xl font-black text-amber-700 dark:text-amber-300 mt-1">
                {summary.currency_symbol || '$'}{Number(summary.pending_pipeline_usd || 0).toLocaleString()}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <div className="text-[11px] font-bold uppercase text-slate-500">Term Payments ($150)</div>
              <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">{summary.term_payments || 0}</div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <div className="text-[11px] font-bold uppercase text-slate-500">Annual Payments ($400)</div>
              <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">{summary.annual_payments || 0}</div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              onClick={exportLedgerCsv}
              className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download size={14} /> Export Ledger CSV
            </button>
          </div>

          {loadingLedger ? (
            <div className="py-10 text-center text-xs text-slate-400">
              <RefreshCw className="w-5 h-5 animate-spin inline mr-2" /> Loading payment ledger...
            </div>
          ) : (
            <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3 text-left">Receipt #</th>
                      <th className="px-4 py-3 text-left">School</th>
                      <th className="px-4 py-3 text-left">Plan / Method</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3 text-left">Paid Date</th>
                      <th className="px-4 py-3 text-right">PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(ledgerData?.entries || []).length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                          No confirmed payments logged yet. Receipts record automatically when you approve a POP or a school redeems an Activation Code.
                        </td>
                      </tr>
                    ) : (
                      ledgerData.entries.map((entry) => (
                        <tr key={entry.id}>
                          <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-white">{entry.receipt_number}</td>
                          <td className="px-4 py-3 font-bold text-slate-800 dark:text-slate-200">{entry.school_name}</td>
                          <td className="px-4 py-3 text-slate-500">
                            {entry.billing_cycle === 'annual' ? 'Annual (365d)' : 'Term (120d)'} ·{' '}
                            <span className="capitalize">{String(entry.payment_method || '').replace(/_/g, ' ')}</span>
                          </td>
                          <td className="px-4 py-3 text-right font-black text-emerald-600 dark:text-emerald-400">
                            ${Number(entry.amount_usd || 0).toFixed(2)}
                          </td>
                          <td className="px-4 py-3 text-slate-500">{new Date(entry.paid_at).toLocaleDateString()}</td>
                          <td className="px-4 py-3 text-right">
                            <button
                              onClick={() => downloadOfficialReceiptPdf(entry)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold cursor-pointer"
                            >
                              <FileDown size={12} /> Receipt
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: BROADCAST CENTER */}
      {subTab === 'broadcasts' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
            <h4 className="text-xs font-black uppercase text-slate-600 dark:text-slate-300">Publish Targeted School Broadcast</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                placeholder="Headline (e.g. Term 1 2027 Renewals Open)"
                value={bcForm.title}
                onChange={(e) => setBcForm({ ...bcForm, title: e.target.value })}
                className="sm:col-span-1 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <select
                value={bcForm.target_audience}
                onChange={(e) => setBcForm({ ...bcForm, target_audience: e.target.value })}
                className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="all">Audience: All Schools</option>
                <option value="active">Audience: Active Schools Only</option>
                <option value="expiring_30d">Audience: Expiring in 30 Days</option>
                <option value="off_season">Audience: Off-Season Archived</option>
              </select>
              <select
                value={bcForm.priority}
                onChange={(e) => setBcForm({ ...bcForm, priority: e.target.value })}
                className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="info">Style: Info (Indigo)</option>
                <option value="warning">Style: Notice (Amber)</option>
                <option value="urgent">Style: Urgent (Rose)</option>
              </select>
            </div>
            <textarea
              rows={2}
              placeholder="Broadcast message displayed as a top banner inside targeted school dashboards..."
              value={bcForm.message}
              onChange={(e) => setBcForm({ ...bcForm, message: e.target.value })}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <div className="flex justify-end">
              <button
                onClick={() => createBcMutation.mutate(bcForm)}
                disabled={!bcForm.title.trim() || !bcForm.message.trim() || createBcMutation.isPending}
                className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Plus size={14} /> Publish Broadcast
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {broadcasts.map((b) => (
              <div key={b.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/40 flex items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-xs text-slate-900 dark:text-white">{b.title}</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">
                      {b.target_audience}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      b.is_active ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-slate-200 text-slate-600'
                    }`}>
                      {b.is_active ? 'Live' : 'Paused'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">{b.message}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => toggleBcMutation.mutate({ id: b.id, is_active: !b.is_active })}
                    className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer"
                  >
                    {b.is_active ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    onClick={() => deleteBcMutation.mutate(b.id)}
                    className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: SUPPORT TICKET QUEUE */}
      {subTab === 'tickets' && (
        <div className="space-y-3">
          {tickets.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">No support tickets submitted by schools yet.</div>
          ) : (
            tickets.map((t) => (
              <div key={t.id} className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/40 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-black text-sm text-slate-900 dark:text-white">{t.subject}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                        {t.school_name}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        t.status === 'resolved'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                          : t.priority === 'urgent'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                            : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                      }`}>
                        {t.status} · {t.priority}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      From {t.reporter_name} ({t.reporter_email}) · {new Date(t.created_at).toLocaleString()}
                    </div>
                  </div>
                  <button
                    onClick={() => handleImpersonate(t.organization_id, t.school_slug, t.school_name)}
                    className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <LogIn size={13} /> Enter Hub
                  </button>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60 p-3 rounded-xl">
                  {t.description}
                </p>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    placeholder="Write a reply to the school..."
                    value={ticketReplies[t.id] ?? t.admin_reply ?? ''}
                    onChange={(e) => setTicketReplies({ ...ticketReplies, [t.id]: e.target.value })}
                    className="flex-1 px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <button
                    onClick={() =>
                      updateTicketMutation.mutate({
                        id: t.id,
                        data: { status: 'resolved', admin_reply: ticketReplies[t.id] ?? t.admin_reply ?? 'Resolved by support team.' }
                      })
                    }
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <CheckCircle2 size={13} /> Reply &amp; Resolve
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}
      {/* SUB-TAB 4: NATIONAL RANKINGS MODERATION & CHILD SAFEGUARDING */}
      {subTab === 'rankings' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-black text-slate-900 dark:text-white">National Rankings Moderation &amp; Safeguarding</h4>
              <p className="text-xs text-slate-500">Verify top marks, catch impossible typos, enforce School-Only masking, or instant-takedown entries.</p>
            </div>
            <button
              onClick={() => syncAllRankingsMutation.mutate()}
              disabled={syncAllRankingsMutation.isPending}
              className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={syncAllRankingsMutation.isPending ? 'animate-spin' : ''} />
              <span>Rebuild All Rankings</span>
            </button>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3 text-left">Event / Division</th>
                    <th className="px-4 py-3 text-left">Mark</th>
                    <th className="px-4 py-3 text-left">School / Privacy</th>
                    <th className="px-4 py-3 text-left">Status</th>
                    <th className="px-4 py-3 text-right">Moderation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rankingsMod.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                        No ranking records synced yet. Click <strong>Rebuild All Rankings</strong> to scan all paid schools.
                      </td>
                    </tr>
                  ) : (
                    rankingsMod.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900 dark:text-white">{r.canonical_event} ({r.discipline})</div>
                          <div className="text-[10px] text-slate-500">{r.age_group} · {r.gender}</div>
                        </td>
                        <td className="px-4 py-3 font-black text-indigo-600 dark:text-indigo-400">
                          {r.display_value}
                          {r.flag_reason && (
                            <div className="text-[10px] font-medium text-rose-500 flex items-center gap-1 mt-0.5">
                              <AlertTriangle size={11} /> {r.flag_reason}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-800 dark:text-slate-200">{r.school_name}</div>
                          <div className="text-[10px] text-slate-400">
                            Mode: {r.force_school_only ? 'Forced School-Only' : r.rankings_privacy_mode}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            r.moderation_status === 'approved'
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                              : r.moderation_status === 'flagged'
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                : 'bg-slate-200 text-slate-600'
                          }`}>
                            {r.moderation_status}{r.verified_by ? ' ✓' : ''}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => moderateRankingMutation.mutate({ id: r.id, data: { moderation_status: 'approved', verify: true } })}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold cursor-pointer"
                            >
                              Verify
                            </button>
                            <button
                              onClick={() => moderateRankingMutation.mutate({ id: r.id, data: { moderation_status: 'approved', force_school_only: true } })}
                              className="px-2 py-1 rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 text-[10px] font-bold cursor-pointer inline-flex items-center gap-1"
                              title="Force School-Only (Hide Child Name)"
                            >
                              <EyeOff size={11} /> School-Only
                            </button>
                            <button
                              onClick={() => moderateRankingMutation.mutate({ id: r.id, data: { moderation_status: 'rejected' } })}
                              className="px-2 py-1 rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 text-[10px] font-bold cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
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
    </div>
  );
}
