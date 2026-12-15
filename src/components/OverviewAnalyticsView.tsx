import { ArrowUpRight, CheckCircle2, Clock, CreditCard, ShieldAlert, TrendingUp, Users } from 'lucide-react';
import type { OverviewResponse } from '../services/api';

interface OverviewAnalyticsViewProps {
  data: OverviewResponse | null;
  loading: boolean;
  daysWindow: number;
  onChangeWindow: (days: number) => void;
  onNavigatePayments: () => void;
  onNavigateMembers: () => void;
}

export function OverviewAnalyticsView({
  data,
  loading,
  daysWindow,
  onChangeWindow,
  onNavigatePayments,
  onNavigateMembers,
}: OverviewAnalyticsViewProps) {
  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-28 rounded-lg border border-slate-200 bg-white p-5 animate-pulse"
            />
          ))}
        </div>
        <div className="h-64 rounded-lg border border-slate-200 bg-white animate-pulse" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        No analytics data available.
      </div>
    );
  }

  const { analytics, pendingPayments, auditLogs, settings } = data;
  const maxRevenue = Math.max(1, ...analytics.plan_breakdown.map((p) => p.revenue));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Revenue & Membership Overview
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Live SQLite metrics for Telegram bot subscriptions, billing point ({settings.billing_point}), and owner actions.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1">
          {[7, 30, 90].map((days) => (
            <button
              key={days}
              type="button"
              onClick={() => onChangeWindow(days)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors font-mono-tabular ${
                daysWindow === days
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {days}d
            </button>
          ))}
        </div>
      </div>

      {/* 4 Core KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>Net Revenue ({daysWindow}d)</span>
            <TrendingUp className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-semibold text-slate-900">
            ${analytics.net_revenue.toFixed(2)}
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-500 font-mono-tabular">
            <span>Gross ${analytics.gross_revenue.toFixed(2)}</span>
            <span>·</span>
            <span>Today ${analytics.daily_net_revenue.toFixed(2)}</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>Active Subscriptions</span>
            <Users className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-semibold text-slate-900">
            {analytics.active_subscriptions}
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-500 font-mono-tabular">
            <span>{analytics.total_registered_users} registered</span>
            <span>·</span>
            <span>{analytics.expired_subscriptions} expired</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>Pending Approvals</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-semibold text-slate-900">
            {analytics.pending_payments}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500 font-mono-tabular">
            <span>{analytics.successful_payments} paid · {analytics.failed_payments} failed</span>
            {analytics.pending_payments > 0 && (
              <button
                type="button"
                onClick={onNavigatePayments}
                className="inline-flex items-center gap-0.5 font-sans font-medium text-indigo-600 hover:text-indigo-700"
              >
                Review
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>Top Tier & Trial Conv</span>
            <CheckCircle2 className="h-4 w-4 text-slate-600" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-semibold text-slate-900">
            {analytics.most_popular_package}
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-500 font-mono-tabular">
            <span>{analytics.trial_conversion_rate}% trial conversion</span>
          </div>
        </div>
      </div>

      {/* Plan Breakdown + Pending Payment Queue */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Subscription Tier Breakdown
            </h3>
            <button
              type="button"
              onClick={onNavigateMembers}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              Manage Members
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-3">Plan Code</th>
                  <th className="px-5 py-3 text-right">Active Members</th>
                  <th className="px-5 py-3 text-right">Net Revenue</th>
                  <th className="px-5 py-3">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {analytics.plan_breakdown.map((row) => {
                  const barPct = Math.round((row.revenue / maxRevenue) * 100);
                  return (
                    <tr key={row.plan_code} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3 font-mono-tabular font-medium text-slate-900">
                        {row.plan_code}
                      </td>
                      <td className="px-5 py-3 text-right font-mono-tabular text-slate-700">
                        {row.active_count}
                      </td>
                      <td className="px-5 py-3 text-right font-mono-tabular font-medium text-slate-900">
                        ${row.revenue.toFixed(2)}
                      </td>
                      <td className="px-5 py-3">
                        <div className="h-2 w-28 overflow-hidden rounded bg-slate-100">
                          <div
                            className="h-full bg-indigo-600"
                            style={{ width: `${Math.max(row.revenue > 0 ? 6 : 0, barPct)}%` }}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {analytics.plan_breakdown.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-5 py-6 text-center text-sm text-slate-500">
                      No active plans recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Pending Manual Payments
            </h3>
            <button
              type="button"
              onClick={onNavigatePayments}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              Open Queue
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {pendingPayments.slice(0, 5).map((pay) => (
              <div key={pay.payment_code} className="flex items-center justify-between gap-4 px-5 py-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                    <CreditCard className="h-4 w-4 shrink-0 text-amber-600" />
                    <span className="truncate font-mono-tabular">{pay.payment_code}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono-tabular text-xs text-slate-600">
                      {pay.plan_code || `Plan #${pay.plan_id}`}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-xs text-slate-500 font-mono-tabular">
                    User {pay.user_id} · {pay.gateway_code || pay.method_type} · TX {pay.tx_reference || 'N/A'}
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono-tabular text-sm font-semibold text-slate-900">
                  ${pay.amount_net.toFixed(2)}
                </div>
              </div>
            ))}
            {pendingPayments.length === 0 && (
              <div className="px-5 py-8 text-center text-sm text-slate-500">
                All payment proofs have been reviewed.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Owner Audit Trail */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-slate-500" />
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Recent Security & Owner Audit Trail
            </h3>
          </div>
          <span className="text-xs text-slate-500 font-mono-tabular">
            Latest {auditLogs.slice(0, 8).length} entries
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium uppercase tracking-wider text-slate-500">
                <th className="px-5 py-2.5">Timestamp (UTC)</th>
                <th className="px-5 py-2.5">Actor ID</th>
                <th className="px-5 py-2.5">Action</th>
                <th className="px-5 py-2.5">Target / Ref</th>
                <th className="px-5 py-2.5">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.slice(0, 8).map((entry) => (
                <tr key={entry.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-2.5 font-mono-tabular text-xs text-slate-500">
                    {entry.created_at.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="px-5 py-2.5 font-mono-tabular text-xs text-slate-700">
                    {entry.actor_id}
                  </td>
                  <td className="px-5 py-2.5 font-mono-tabular text-xs font-medium text-slate-900">
                    {entry.action_type}
                  </td>
                  <td className="px-5 py-2.5 font-mono-tabular text-xs text-slate-600">
                    {[entry.target_user_id ? `UID ${entry.target_user_id}` : null, entry.related_ref]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </td>
                  <td className="px-5 py-2.5 text-xs font-medium text-emerald-700">
                    {entry.result}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
