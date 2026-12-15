import { useState } from 'react';
import { CalendarPlus, History, RotateCcw, Search, ShieldOff, UserPlus, X } from 'lucide-react';
import { premiumApi } from '../services/api';
import type {
  PremiumPlan,
  PremiumSubscription,
  SubscriptionHistoryEntry,
  SubscriptionStatus,
  UsageEntry,
} from '../types/premium';

interface MembersSubscriptionsViewProps {
  actorId: number;
  subscriptions: PremiumSubscription[];
  plans: PremiumPlan[];
  statusFilter: string;
  searchQuery: string;
  onFilterChange: (status: string, search: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function MembersSubscriptionsView({
  actorId,
  subscriptions,
  plans,
  statusFilter,
  searchQuery,
  onFilterChange,
  onRefresh,
  onNotify,
}: MembersSubscriptionsViewProps) {
  const [grantModalOpen, setGrantModalOpen] = useState(false);
  const [grantUserId, setGrantUserId] = useState('1002');
  const [grantPlanCode, setGrantPlanCode] = useState(plans[1]?.plan_code || 'GOLD');
  const [grantDays, setGrantDays] = useState('');

  const [extendTarget, setExtendTarget] = useState<PremiumSubscription | null>(null);
  const [extendDays, setExtendDays] = useState('15');
  const [extendFromNow, setExtendFromNow] = useState(false);

  const [historyTarget, setHistoryTarget] = useState<PremiumSubscription | null>(null);
  const [historyData, setHistoryData] = useState<{
    subHistory: SubscriptionHistoryEntry[];
    usageHistory: UsageEntry[];
  } | null>(null);

  const activePlans = plans.filter((p) => p.status !== 'ARCHIVED');

  const resolvedGrantPlanCode = activePlans.some((p) => p.plan_code === grantPlanCode)
    ? grantPlanCode
    : activePlans.find((p) => p.plan_code !== 'FREE')?.plan_code ||
      activePlans[0]?.plan_code ||
      'GOLD';

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const uid = Number(grantUserId);
      const days = grantDays.trim() === '' ? undefined : Number(grantDays);
      await premiumApi.grantSubscription(actorId, {
        userId: uid,
        planCode: resolvedGrantPlanCode,
        durationDays: days,
      });
      onNotify('success', `Granted ${resolvedGrantPlanCode} to user ${uid}.`);
      setGrantModalOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to grant plan.');
    }
  };

  const handleExtend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendTarget) return;
    try {
      await premiumApi.extendSubscription(
        actorId,
        extendTarget.user_id,
        Number(extendDays),
        extendFromNow,
      );
      onNotify(
        'success',
        `Extended user ${extendTarget.user_id} by ${extendDays} days.`,
      );
      setExtendTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to extend subscription.');
    }
  };

  const handleStatusChange = async (userId: number, status: SubscriptionStatus) => {
    try {
      await premiumApi.changeSubscriptionStatus(actorId, userId, status, 'Owner console change');
      onNotify('success', `User ${userId} status changed to ${status}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to change status.');
    }
  };

  const handleRevoke = async (userId: number) => {
    try {
      await premiumApi.revokeSubscription(actorId, userId);
      onNotify('success', `User ${userId} reverted to FREE tier.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to revoke plan.');
    }
  };

  const handleResetUsage = async (userId: number) => {
    try {
      await premiumApi.resetDailyUsage(actorId, userId);
      onNotify('success', `Daily OTP quota reset for user ${userId}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to reset quota.');
    }
  };

  const openHistory = async (sub: PremiumSubscription) => {
    setHistoryTarget(sub);
    setHistoryData(null);
    try {
      const data = await premiumApi.getSubscriptionHistory(actorId, sub.user_id);
      setHistoryData(data);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load history.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Members & Subscriptions
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Grant plans, extend validity, reset daily OTP usage, suspend/pause, or revoke back to Free.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (!grantPlanCode && activePlans.length > 0) {
              setGrantPlanCode(activePlans[0].plan_code);
            }
            setGrantModalOpen(true);
          }}
          className="inline-flex items-center gap-2 rounded-md bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-700"
        >
          <UserPlus className="h-4 w-4" />
          Grant Subscription
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-1">
          {['ALL', 'ACTIVE', 'PAUSED', 'SUSPENDED', 'EXPIRED', 'CANCELLED'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => onFilterChange(st, searchQuery)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                statusFilter === st
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onFilterChange(statusFilter, e.target.value)}
            placeholder="Search user ID, username, SUB..."
            className="w-full rounded-md border border-slate-300 py-1.5 pl-9 pr-3 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Subscriptions Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3">Member & Sub Code</th>
                <th className="px-5 py-3">Plan</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Daily Quota</th>
                <th className="px-5 py-3">Expires</th>
                <th className="px-5 py-3 text-right">Owner Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {subscriptions.map((sub) => {
                const used = sub.used_today ?? sub.daily_usage;
                const limit = sub.snapshot.daily_limit;
                return (
                  <tr key={sub.sub_code} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-slate-900">
                        {sub.member_name || `User ${sub.user_id}`}
                        {sub.member_username ? (
                          <span className="ml-1.5 text-xs text-slate-500">
                            @{sub.member_username}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 font-mono-tabular text-xs text-slate-500">
                        UID {sub.user_id} · {sub.sub_code}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="font-mono-tabular font-semibold text-slate-900">
                        {sub.snapshot.plan_code}
                      </span>
                      <div className="text-xs text-slate-500">{sub.snapshot.name}</div>
                    </td>
                    <td className="px-5 py-3.5">
                      <select
                        value={sub.status}
                        onChange={(e) =>
                          handleStatusChange(sub.user_id, e.target.value as SubscriptionStatus)
                        }
                        aria-label={`Status for user ${sub.user_id}`}
                        className={`rounded border border-slate-200 bg-white px-2 py-1 text-xs font-semibold focus:border-indigo-600 focus:outline-none ${
                          sub.status === 'ACTIVE'
                            ? 'text-emerald-700'
                            : sub.status === 'PAUSED'
                              ? 'text-amber-700'
                              : 'text-rose-700'
                        }`}
                      >
                        {['ACTIVE', 'PAUSED', 'SUSPENDED', 'EXPIRED', 'CANCELLED'].map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono-tabular">
                      <span className="font-medium text-slate-900">{used}</span>
                      <span className="text-slate-400"> / {limit}</span>
                    </td>
                    <td className="px-5 py-3.5 font-mono-tabular text-xs text-slate-600">
                      {sub.expires_at ? sub.expires_at.slice(0, 10) : 'Never'}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setExtendTarget(sub);
                            setExtendDays('15');
                            setExtendFromNow(false);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <CalendarPlus className="h-3.5 w-3.5" />
                          Extend
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResetUsage(sub.user_id)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reset Quota
                        </button>
                        <button
                          type="button"
                          onClick={() => openHistory(sub)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <History className="h-3.5 w-3.5" />
                          Logs
                        </button>
                        {sub.snapshot.plan_code !== 'FREE' && (
                          <button
                            type="button"
                            onClick={() => handleRevoke(sub.user_id)}
                            className="inline-flex items-center gap-1 rounded border border-rose-200 px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
                          >
                            <ShieldOff className="h-3.5 w-3.5" />
                            Revoke
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {subscriptions.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-sm text-slate-500">
                    No matching subscriptions found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Grant Modal */}
      {grantModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Grant or Switch User Plan
              </h3>
              <button
                type="button"
                onClick={() => setGrantModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleGrant} className="space-y-4 p-5">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Telegram User ID
                </label>
                <input
                  required
                  type="number"
                  value={grantUserId}
                  onChange={(e) => setGrantUserId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Target Package
                </label>
                <select
                  value={resolvedGrantPlanCode}
                  onChange={(e) => setGrantPlanCode(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                >
                  {activePlans.map((p) => (
                    <option key={p.plan_code} value={p.plan_code}>
                      {p.plan_code} · {p.name} (${p.price.toFixed(2)}, {p.daily_limit}/day)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Custom Duration Override (Days, optional)
                </label>
                <input
                  min="1"
                  type="number"
                  value={grantDays}
                  onChange={(e) => setGrantDays(e.target.value)}
                  placeholder="Leave blank for package default"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setGrantModalOpen(false)}
                  className="rounded-md border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  Confirm Grant
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Extend Modal */}
      {extendTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Extend Subscription · UID {extendTarget.user_id}
              </h3>
              <button
                type="button"
                onClick={() => setExtendTarget(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleExtend} className="space-y-4 p-5">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Days to Add
                </label>
                <input
                  required
                  min="1"
                  type="number"
                  value={extendDays}
                  onChange={(e) => setExtendDays(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={extendFromNow}
                  onChange={(e) => setExtendFromNow(e.target.checked)}
                />
                Calculate from current time instead of existing expiry
              </label>
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setExtendTarget(null)}
                  className="rounded-md border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  Apply Extension
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Subscription & Usage History · UID {historyTarget.user_id}
              </h3>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {!historyData ? (
                <div className="py-8 text-center text-sm text-slate-500">Loading logs...</div>
              ) : (
                <>
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Subscription Lifecycle ({historyData.subHistory.length})
                    </h4>
                    <div className="mt-2 divide-y divide-slate-100 rounded border border-slate-200">
                      {historyData.subHistory.map((h) => (
                        <div key={h.id} className="px-3.5 py-2.5 text-xs">
                          <div className="flex items-center justify-between font-mono-tabular">
                            <span className="font-semibold text-slate-900">
                              {h.action} · {h.old_plan_code || '—'} → {h.new_plan_code || '—'}
                            </span>
                            <span className="text-slate-500">
                              {h.created_at.slice(0, 19).replace('T', ' ')}
                            </span>
                          </div>
                          {h.details && <div className="mt-0.5 text-slate-600">{h.details}</div>}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      OTP Usage Logs ({historyData.usageHistory.length})
                    </h4>
                    <div className="mt-2 divide-y divide-slate-100 rounded border border-slate-200">
                      {historyData.usageHistory.map((u) => (
                        <div
                          key={u.id}
                          className="flex items-center justify-between px-3.5 py-2 font-mono-tabular text-xs"
                        >
                          <span className="text-slate-900">
                            {u.operation_type} · {u.billing_point} ({u.units} unit)
                          </span>
                          <span className={u.status === 'CONSUMED' ? 'text-emerald-700' : 'text-rose-700'}>
                            {u.status} · {u.created_at.slice(0, 19).replace('T', ' ')}
                          </span>
                        </div>
                      ))}
                      {historyData.usageHistory.length === 0 && (
                        <div className="px-3.5 py-4 text-center text-xs text-slate-500">
                          No usage logs recorded for this user.
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
