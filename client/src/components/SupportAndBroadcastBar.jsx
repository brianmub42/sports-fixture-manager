import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supportApi } from '../api.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useToast } from '../contexts/ToastContext.jsx';
import { Megaphone, LifeBuoy, X, Send, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';

export function PlatformBroadcastBanners() {
  const [dismissedIds, setDismissedIds] = useState([]);
  const { data: broadcasts = [] } = useQuery({
    queryKey: ['workspace_broadcasts'],
    queryFn: () => supportApi.getBroadcasts().then((r) => r.data),
    staleTime: 60000
  });

  const visible = broadcasts.filter((b) => !dismissedIds.includes(b.id));
  if (visible.length === 0) return null;

  return (
    <div className="space-y-2 mb-4">
      {visible.map((b) => {
        const style =
          b.priority === 'urgent'
            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
            : b.priority === 'warning'
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
              : 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-200';
        return (
          <div key={b.id} className={`flex items-start justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs ${style}`}>
            <div className="flex items-start gap-2">
              {b.priority === 'urgent' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <Megaphone className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div>
                <span className="font-black mr-1.5">{b.title}:</span>
                <span>{b.message}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDismissedIds((prev) => [...prev, b.id])}
              className="opacity-60 hover:opacity-100 cursor-pointer shrink-0"
              title="Dismiss notice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function SupportDeskModal({ isOpen, onClose }) {
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('general');
  const [priority, setPriority] = useState('normal');

  const { data: tickets = [] } = useQuery({
    queryKey: ['workspace_tickets'],
    queryFn: () => supportApi.getTickets().then((r) => r.data),
    enabled: isOpen && isAuthenticated
  });

  const createMutation = useMutation({
    mutationFn: (payload) => supportApi.createTicket(payload).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace_tickets'] });
      showToast('Support ticket submitted! Platform support has been notified.', 'success');
      setSubject('');
      setDescription('');
    },
    onError: (err) => showToast(err.response?.data?.error || 'Failed to submit ticket', 'error')
  });

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <LifeBuoy className="w-5 h-5 text-indigo-500" />
            <div>
              <h3 className="text-sm font-black text-gray-900 dark:text-white">Platform Support Desk</h3>
              <p className="text-[11px] text-gray-500">Report a fixture, scoring, or billing issue directly to eTechZim</p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate({ subject, description, category, priority });
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
              >
                <option value="general">General Help</option>
                <option value="fixtures">Fixtures / Schedule</option>
                <option value="scoring">Live Scores / Standings</option>
                <option value="billing">Billing / Renewal</option>
                <option value="technical">Technical Issue</option>
              </select>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
              >
                <option value="normal">Normal Priority</option>
                <option value="high">High (Event Day)</option>
                <option value="urgent">Urgent (Live Match)</option>
              </select>
            </div>
            <input
              type="text"
              required
              placeholder="Short summary (e.g. Need help importing athletics lanes)"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
            />
            <textarea
              rows={3}
              required
              placeholder="Describe the issue..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
            />
            <button
              type="submit"
              disabled={createMutation.isPending || !subject.trim() || !description.trim()}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{createMutation.isPending ? 'Sending...' : 'Submit Support Ticket'}</span>
            </button>
          </form>

          {tickets.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-gray-200 dark:border-gray-800">
              <h4 className="text-[11px] font-black uppercase text-gray-500">Your Recent Tickets</h4>
              {tickets.map((t) => (
                <div key={t.id} className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-gray-900 dark:text-white">{t.subject}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase inline-flex items-center gap-1 ${
                      t.status === 'resolved'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                    }`}>
                      {t.status === 'resolved' ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                      {t.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-gray-500 text-[11px]">{t.description}</p>
                  {t.admin_reply && (
                    <div className="mt-1.5 p-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200 text-[11px]">
                      <strong>Support Reply:</strong> {t.admin_reply}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
