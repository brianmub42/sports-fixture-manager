import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { superadminApi } from '../../api.js';
import { Settings, Save, RefreshCw, CreditCard, Shield, Globe, AlertTriangle, Check, KeyRound, Plus, Copy, Trash2 } from 'lucide-react';
import { useToast } from '../../contexts/ToastContext.jsx';

export default function PlatformSettingsTab() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [form, setForm] = useState({});
  const [newCodeCycle, setNewCodeCycle] = useState('term');
  const [newCodeHint, setNewCodeHint] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['superadmin_platform_settings'],
    queryFn: () => superadminApi.getSettings().then(r => r.data)
  });

  const { data: activationCodes = [], refetch: refetchCodes } = useQuery({
    queryKey: ['superadmin_activation_codes'],
    queryFn: () => superadminApi.getActivationCodes().then(r => r.data)
  });

  const createCodeMutation = useMutation({
    mutationFn: (payload) => superadminApi.createActivationCode(payload).then(r => r.data),
    onSuccess: (created) => {
      refetchCodes();
      setNewCodeHint('');
      showToast(`Activation code ${created.code} generated!`, 'success');
    },
    onError: (err) => showToast(err.response?.data?.error || 'Failed to generate code', 'error')
  });

  const revokeCodeMutation = useMutation({
    mutationFn: (id) => superadminApi.revokeActivationCode(id),
    onSuccess: () => {
      refetchCodes();
      showToast('Activation code revoked', 'success');
    }
  });

  useEffect(() => {
    if (data?.settings) {
      const map = {};
      data.settings.forEach(s => {
        map[s.key] = s.value;
      });
      setForm(map);
    }
  }, [data]);

  const updateMutation = useMutation({
    mutationFn: (settings) => superadminApi.updateSettings(settings),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['superadmin_platform_settings'] });
      showToast('Platform settings saved successfully!', 'success');
    },
    onError: (err) => alert('Failed to save settings: ' + (err.response?.data?.error || err.message))
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    updateMutation.mutate(form);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <RefreshCw className="w-8 h-8 text-blue-500 animate-spin" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6 max-w-4xl">
      {/* 1. Subscription & Billing Rules */}
      <div className="k-card p-5">
        <div className="flex items-center gap-2 mb-4 pb-3 border-b border-slate-150 dark:border-slate-800">
          <div className="p-2 bg-green-50 dark:bg-green-950/40 text-green-600 dark:text-green-400 rounded-xl">
            <CreditCard size={18} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Subscription &amp; License Terms</h3>
            <p className="text-xs text-slate-400">Controls default durations for newly registered or approved tournament workspaces</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Per-Term Price (USD)
            </label>
            <input
              type="number"
              min="1"
              value={form.term_price_usd || '150'}
              onChange={(e) => setForm({ ...form, term_price_usd: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 font-semibold"
            />
            <p className="text-[11px] text-slate-400 mt-1">Fixed price per school term (default: $150)</p>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Annual Price (USD)
            </label>
            <input
              type="number"
              min="1"
              value={form.annual_price_usd || '400'}
              onChange={(e) => setForm({ ...form, annual_price_usd: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 font-semibold"
            />
            <p className="text-[11px] text-slate-400 mt-1">Fixed annual price per school (default: $400)</p>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Grace Period Duration (Days)
            </label>
            <input
              type="number"
              min="0"
              max="30"
              value={form.grace_period_days || '3'}
              onChange={(e) => setForm({ ...form, grace_period_days: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 font-semibold"
            />
            <p className="text-[11px] text-slate-400 mt-1">Days before an expired school is locked out</p>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Per-Term Duration (Days)
            </label>
            <input
              type="number"
              min="30"
              max="200"
              value={form.term_duration_days || '120'}
              onChange={(e) => setForm({ ...form, term_duration_days: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 font-semibold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Annual Duration (Days)
            </label>
            <input
              type="number"
              min="300"
              max="400"
              value={form.annual_duration_days || '365'}
              onChange={(e) => setForm({ ...form, annual_duration_days: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 font-semibold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Currency Symbol
            </label>
            <input
              type="text"
              maxLength={5}
              value={form.currency_symbol || '$'}
              onChange={(e) => setForm({ ...form, currency_symbol: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 font-semibold"
            />
          </div>

          <div className="sm:col-span-3">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Payment Instructions (Shown to Schools on Registration &amp; Login Gate)
            </label>
            <textarea
              rows={2}
              value={form.payment_instructions || ''}
              onChange={(e) => setForm({ ...form, payment_instructions: e.target.value })}
              placeholder="Bank name, account number, EcoCash/InnBucks details..."
              className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 font-medium"
            />
          </div>
        </div>
      </div>

      {/* 1.5 Single-Use Pre-Paid Activation Codes */}
      <div className="k-card p-5 space-y-4">
        <div className="flex items-center gap-2 pb-3 border-b border-slate-150 dark:border-slate-800">
          <div className="p-2 bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400 rounded-xl">
            <KeyRound size={18} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Pre-Paid Activation Codes</h3>
            <p className="text-xs text-slate-400">Generate 1-click single-use codes for schools that paid upfront so they unlock instantly on signup</p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <select
            value={newCodeCycle}
            onChange={(e) => setNewCodeCycle(e.target.value)}
            className="px-3 py-2 text-xs font-bold rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          >
            <option value="term">Per Term ({form.currency_symbol || '$'}{form.term_price_usd || '150'} · {form.term_duration_days || '120'}d)</option>
            <option value="annual">Annual ({form.currency_symbol || '$'}{form.annual_price_usd || '400'} · {form.annual_duration_days || '365'}d)</option>
          </select>
          <input
            type="text"
            value={newCodeHint}
            onChange={(e) => setNewCodeHint(e.target.value)}
            placeholder="School name / note (optional, e.g. Prince Edward)"
            className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          />
          <button
            type="button"
            onClick={() => createCodeMutation.mutate({ billing_cycle: newCodeCycle, school_hint: newCodeHint })}
            disabled={createCodeMutation.isPending}
            className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} />
            <span>Generate Code</span>
          </button>
        </div>

        {activationCodes.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left">Code</th>
                  <th className="px-3 py-2 text-left">Plan</th>
                  <th className="px-3 py-2 text-left">Note / Redeemed By</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {activationCodes.slice(0, 10).map((ac) => {
                  const status = ac.redeemed_by_org_id ? 'Redeemed' : ac.is_revoked ? 'Revoked' : 'Ready';
                  return (
                    <tr key={ac.id}>
                      <td className="px-3 py-2 font-mono font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                        <span>{ac.code}</span>
                        {status === 'Ready' && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(ac.code);
                              showToast(`Copied ${ac.code}`, 'success');
                            }}
                            className="text-slate-400 hover:text-purple-500 cursor-pointer"
                            title="Copy code"
                          >
                            <Copy size={12} />
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2 font-semibold">
                        {ac.billing_cycle === 'annual' ? 'Annual' : 'Term'} ({ac.duration_days}d · ${ac.amount_usd})
                      </td>
                      <td className="px-3 py-2 text-slate-500">
                        {ac.redeemed_school_name || ac.school_hint || '—'}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          status === 'Ready'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                            : status === 'Redeemed'
                              ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                              : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}>
                          {status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {status === 'Ready' && (
                          <button
                            type="button"
                            onClick={() => revokeCodeMutation.mutate(ac.id)}
                            className="text-slate-400 hover:text-rose-500 cursor-pointer"
                            title="Revoke code"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 2. Platform Branding & Contact */}
      <div className="k-card p-5">
        <div className="flex items-center gap-2 mb-4 pb-3 border-b border-slate-150 dark:border-slate-800">
          <div className="p-2 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 rounded-xl">
            <Globe size={18} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Platform Identity &amp; Support</h3>
            <p className="text-xs text-slate-400">Global brand configuration and official superadmin contact details</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Platform Brand Name
            </label>
            <input
              type="text"
              value={form.platform_name || 'FixtureGrid'}
              onChange={(e) => setForm({ ...form, platform_name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 font-semibold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Support / Billing Inquiries Email
            </label>
            <input
              type="email"
              value={form.support_email || 'support@fixturegrid.co.zw'}
              onChange={(e) => setForm({ ...form, support_email: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 font-semibold"
            />
          </div>
        </div>
      </div>

      {/* 3. Security, Access & Maintenance Mode */}
      <div className="k-card p-5">
        <div className="flex items-center gap-2 mb-4 pb-3 border-b border-slate-150 dark:border-slate-800">
          <div className="p-2 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 rounded-xl">
            <Shield size={18} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Access Control &amp; Platform Maintenance</h3>
            <p className="text-xs text-slate-400">Emergency lockdown and registration safeguards</p>
          </div>
        </div>

        <div className="space-y-4">
          <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer">
            <div>
              <span className="text-sm font-bold text-slate-800 dark:text-slate-200 block">Global Maintenance Mode</span>
              <span className="text-xs text-slate-400">When enabled, only Superadmins can log in. All other users see a maintenance screen.</span>
            </div>
            <input
              type="checkbox"
              checked={form.maintenance_mode === 'true'}
              onChange={(e) => setForm({ ...form, maintenance_mode: e.target.checked ? 'true' : 'false' })}
              className="w-5 h-5 text-amber-600 rounded border-slate-300"
            />
          </label>

          {form.maintenance_mode === 'true' && (
            <div>
              <label className="block text-xs font-bold text-amber-600 dark:text-amber-400 mb-1 flex items-center gap-1">
                <AlertTriangle size={13} />
                Maintenance Notice Message
              </label>
              <textarea
                rows={2}
                value={form.maintenance_message || ''}
                onChange={(e) => setForm({ ...form, maintenance_message: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-amber-300 dark:border-amber-700/60 rounded-xl bg-amber-50/50 dark:bg-amber-950/20"
              />
            </div>
          )}

          <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer">
            <div>
              <span className="text-sm font-bold text-slate-800 dark:text-slate-200 block">Allow Self-Registration for New Workspaces</span>
              <span className="text-xs text-slate-400">When disabled, new workspaces can only be created by Superadmins.</span>
            </div>
            <input
              type="checkbox"
              checked={form.allow_public_registration !== 'false'}
              onChange={(e) => setForm({ ...form, allow_public_registration: e.target.checked ? 'true' : 'false' })}
              className="w-5 h-5 text-blue-600 rounded border-slate-300"
            />
          </label>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={updateMutation.isPending}
          className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50"
        >
          <Save size={14} />
          <span>{updateMutation.isPending ? 'Saving...' : 'Save All Settings'}</span>
        </button>
      </div>
    </form>
  );
}
