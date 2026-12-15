import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  Edit3,
  Globe,
  History,
  KeyRound,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sliders,
  StickyNote,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { premiumApi, type OwnerPaymentDashboardResponse } from '../services/api';
import type {
  ManualPaymentMethod,
  PaymentGatewayConfig,
  PaymentMode,
  PaymentStatus,
  PremiumPayment,
  PremiumPlan,
} from '../types/premium';

type PaymentSubTab = 'queue' | 'gateways' | 'manual' | 'settings' | 'analytics';

interface PaymentsViewProps {
  actorId: number;
  plans: PremiumPlan[];
  onRefresh: () => Promise<void>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

function statusColorClass(status: PaymentStatus): string {
  if (status === 'PAID' || status === 'APPROVED') return 'text-emerald-700';
  if (status === 'PENDING' || status === 'PROCESSING' || status === 'CREATED') {
    return 'text-amber-700';
  }
  if (status === 'REFUNDED') return 'text-indigo-700';
  return 'text-rose-700';
}

export function PaymentsView({
  actorId,
  plans,
  onRefresh,
  onNotify,
}: PaymentsViewProps) {
  const [subTab, setSubTab] = useState<PaymentSubTab>('queue');
  const [dashboard, setDashboard] = useState<OwnerPaymentDashboardResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const [statusFilter, setStatusFilter] = useState<PaymentStatus | 'ALL'>('ALL');
  const [modeFilter, setModeFilter] = useState<'ALL' | PaymentMode>('ALL');
  const [searchInput, setSearchInput] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [reviewNoteMap, setReviewNoteMap] = useState<Record<string, string>>({});

  // Confirmation modal for Approve / Reject / Refund / Delete
  const [confirmModal, setConfirmModal] = useState<{
    action: 'APPROVE' | 'REJECT' | 'REFUND' | 'REQUEST_INFO';
    payment: PremiumPayment;
    note: string;
    revokeOnRefund: boolean;
  } | null>(null);

  // Internal Note modal
  const [noteModal, setNoteModal] = useState<{
    payment: PremiumPayment;
    internalNote: string;
  } | null>(null);

  // User Payment History modal
  const [userHistoryModal, setUserHistoryModal] = useState<{
    userId: number;
    payments: PremiumPayment[];
  } | null>(null);

  // Gateway edit modal
  const [editingGateway, setEditingGateway] = useState<{
    gateway_code: string;
    display_name: string;
    mode: 'TEST' | 'LIVE';
    api_base_url: string;
    webhook_url: string;
    success_url: string;
    cancel_url: string;
    currency: string;
    min_amount: number;
    max_amount: number;
    merchant_id: string;
    store_id: string;
    allowed_plan_codes: string;
    instructions: string;
    is_enabled: number;
  } | null>(null);

  // Manual method add/edit modal
  const [manualModal, setManualModal] = useState<{
    id: number | null;
    name: string;
    method_code: string;
    account_number: string;
    account_type: string;
    instructions: string;
    reference_instructions: string;
    currency: string;
    min_amount: number;
    max_amount: number;
    require_proof: number;
    allowed_plan_codes: string;
    is_enabled: number;
  } | null>(null);

  // Payment settings draft
  const [settingsDraft, setSettingsDraft] = useState<Record<string, string>>({});

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const data = await premiumApi.getPaymentDashboard(
        actorId,
        statusFilter,
        modeFilter,
        searchQuery,
      );
      setDashboard(data);
      setSettingsDraft(data.settings);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Failed to load payment management console.',
      );
    } finally {
      setLoading(false);
    }
  }, [actorId, statusFilter, modeFilter, searchQuery, onNotify]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const paidPlans = plans.filter((p) => p.plan_code !== 'FREE' && p.status !== 'ARCHIVED');

  const executeConfirmAction = async () => {
    if (!confirmModal) return;
    const { action, payment, note, revokeOnRefund } = confirmModal;
    setBusyCode(payment.payment_code);
    try {
      if (action === 'APPROVE') {
        const res = await premiumApi.approvePayment(
          actorId,
          payment.payment_code,
          note.trim() || 'Verified by Bot Owner',
        );
        onNotify('success', res.message);
      } else if (action === 'REJECT') {
        const res = await premiumApi.rejectOrRefundPayment(
          actorId,
          payment.payment_code,
          'REJECTED',
          note.trim() || 'Proof could not be verified',
        );
        onNotify('success', res.message);
      } else if (action === 'REFUND') {
        const res = await premiumApi.rejectOrRefundPayment(
          actorId,
          payment.payment_code,
          'REFUNDED',
          note.trim() || 'Refunded by Owner',
          revokeOnRefund,
        );
        onNotify('success', res.message);
      } else if (action === 'REQUEST_INFO') {
        const res = await premiumApi.requestPaymentMoreInfo(
          actorId,
          payment.payment_code,
          note.trim() || 'Please send clearer transaction proof or exact TX ID.',
        );
        onNotify('success', res.message);
      }
      setConfirmModal(null);
      await loadDashboard();
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Payment action failed.');
    } finally {
      setBusyCode(null);
    }
  };

  const handleSaveInternalNote = async () => {
    if (!noteModal) return;
    setBusyCode(noteModal.payment.payment_code);
    try {
      await premiumApi.updatePaymentInternalNote(
        actorId,
        noteModal.payment.payment_code,
        noteModal.internalNote,
      );
      onNotify('success', `Internal note saved for ${noteModal.payment.payment_code}.`);
      setNoteModal(null);
      await loadDashboard();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save internal note.');
    } finally {
      setBusyCode(null);
    }
  };

  const handleOpenUserHistory = async (userId: number) => {
    try {
      const res = await premiumApi.getUserPaymentHistory(actorId, userId);
      setUserHistoryModal({ userId, payments: res.payments });
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to fetch user history.');
    }
  };

  const handleToggleGateway = async (gw: PaymentGatewayConfig) => {
    try {
      const nextState = gw.is_enabled ? 0 : 1;
      await premiumApi.updatePaymentGateway(actorId, gw.gateway_code, {
        is_enabled: nextState,
      });
      onNotify(
        'success',
        `${gw.display_name} ${nextState ? 'enabled' : 'disabled'}.`,
      );
      await loadDashboard();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to toggle gateway.');
    }
  };

  const handleSaveGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGateway) return;
    try {
      await premiumApi.updatePaymentGateway(actorId, editingGateway.gateway_code, {
        display_name: editingGateway.display_name,
        mode: editingGateway.mode,
        api_base_url: editingGateway.api_base_url,
        webhook_url: editingGateway.webhook_url,
        success_url: editingGateway.success_url,
        cancel_url: editingGateway.cancel_url,
        currency: editingGateway.currency,
        min_amount: Number(editingGateway.min_amount),
        max_amount: Number(editingGateway.max_amount),
        merchant_id: editingGateway.merchant_id,
        store_id: editingGateway.store_id,
        allowed_plan_codes: editingGateway.allowed_plan_codes
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        instructions: editingGateway.instructions,
        is_enabled: editingGateway.is_enabled,
      });
      onNotify('success', `Gateway ${editingGateway.display_name} updated.`);
      setEditingGateway(null);
      await loadDashboard();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save gateway config.');
    }
  };

  const handleSaveManualMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualModal) return;
    try {
      const payload = {
        name: manualModal.name,
        method_code: manualModal.method_code || undefined,
        account_number: manualModal.account_number,
        account_type: manualModal.account_type,
        instructions: manualModal.instructions,
        reference_instructions: manualModal.reference_instructions,
        currency: manualModal.currency,
        min_amount: Number(manualModal.min_amount),
        max_amount: Number(manualModal.max_amount),
        require_proof: manualModal.require_proof,
        allowed_plan_codes: manualModal.allowed_plan_codes
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        is_enabled: manualModal.is_enabled,
      };
      if (manualModal.id === null) {
        await premiumApi.createManualMethod(actorId, payload);
        onNotify('success', `Manual payment method "${manualModal.name}" created.`);
      } else {
        await premiumApi.updateManualMethod(actorId, manualModal.id, payload);
        onNotify('success', `Manual payment method "${manualModal.name}" updated.`);
      }
      setManualModal(null);
      await loadDashboard();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save manual method.');
    }
  };

  const handleToggleManualMethod = async (m: ManualPaymentMethod) => {
    try {
      const next = m.is_enabled ? 0 : 1;
      await premiumApi.updateManualMethod(actorId, m.id, { is_enabled: next });
      onNotify('success', `${m.name} ${next ? 'enabled' : 'disabled'}.`);
      await loadDashboard();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to toggle method.');
    }
  };

  const handleDeleteManualMethod = async (m: ManualPaymentMethod) => {
    try {
      await premiumApi.deleteManualMethod(actorId, m.id);
      onNotify('success', `Deleted manual method "${m.name}".`);
      await loadDashboard();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete method.');
    }
  };

  const handleSavePaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const keys = [
        'payment_mode',
        'auto_payments_enabled',
        'manual_payments_enabled',
        'default_payment_mode',
        'allowed_currencies',
        'payment_session_expiry_minutes',
        'payment_min_amount',
        'payment_max_amount',
        'manual_require_proof',
        'payment_confirmation_message',
        'payment_failed_message',
        'refund_policy_text',
        'notify_user_payment_events',
        'notify_owner_payment_events',
      ];
      const updates: Record<string, string> = {};
      for (const k of keys) {
        if (settingsDraft[k] !== undefined) updates[k] = settingsDraft[k];
      }
      await premiumApi.updateSettings(actorId, updates);
      onNotify('success', 'Payment settings updated.');
      await loadDashboard();
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update settings.');
    }
  };

  const payments = dashboard?.payments ?? [];
  const gateways = dashboard?.gateways ?? [];
  const manualMethods = dashboard?.manualMethods ?? [];
  const analytics = dashboard?.paymentAnalytics;
  const notifications = dashboard?.notifications ?? [];

  const statusTabs: Array<{ id: PaymentStatus | 'ALL'; label: string }> = [
    { id: 'ALL', label: 'All History' },
    { id: 'PENDING', label: 'Pending' },
    { id: 'PAID', label: 'Successful' },
    { id: 'FAILED', label: 'Failed' },
    { id: 'REJECTED', label: 'Rejected' },
    { id: 'REFUNDED', label: 'Refunds' },
    { id: 'PROCESSING', label: 'Processing' },
    { id: 'EXPIRED', label: 'Expired' },
  ];

  const subTabs: Array<{ id: PaymentSubTab; label: string; icon: typeof Wallet }> = [
    { id: 'queue', label: 'Transactions & Review', icon: Wallet },
    { id: 'gateways', label: 'Automatic Gateways', icon: Globe },
    { id: 'manual', label: 'Manual Methods', icon: Sliders },
    { id: 'settings', label: 'Settings & Alerts', icon: Settings },
    { id: 'analytics', label: 'Payment Analytics', icon: TrendingUp },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Dual-Mode Payment Management
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Configure Automatic API Gateways, Manual Payment Methods, Verification Queue, Refunds, Settings, and Separate Revenue Analytics.
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            void premiumApi
              .downloadOwnerFile(actorId, '/api/premium/owner/export/csv', 'premium_payments_report.csv')
              .catch((err) => onNotify('error', err instanceof Error ? err.message : 'Export failed.'))
          }
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Export Payments CSV
        </button>
      </div>

      {/* Top Module Switcher */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-1.5">
        {subTabs.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
              {t.id === 'queue' && analytics && analytics.pending_manual_count > 0 && (
                <span className={`font-mono-tabular ${active ? 'text-amber-300' : 'text-amber-600'}`}>
                  ({analytics.pending_manual_count})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Summary Strip */}
      {analytics && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Automatic Revenue
            </div>
            <div className="mt-1 font-mono-tabular text-lg font-semibold text-slate-900">
              ${analytics.automatic_revenue.toFixed(2)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Manual Revenue
            </div>
            <div className="mt-1 font-mono-tabular text-lg font-semibold text-slate-900">
              ${analytics.manual_revenue.toFixed(2)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Pending Manual Review
            </div>
            <div className="mt-1 font-mono-tabular text-lg font-semibold text-amber-700">
              {analytics.pending_manual_count}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Verified Net Total
            </div>
            <div className="mt-1 font-mono-tabular text-lg font-semibold text-emerald-700">
              ${analytics.net_revenue.toFixed(2)}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 1: TRANSACTIONS, QUEUE, HISTORY, REFUNDS & SEARCH */}
      {subTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1">
              {statusTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={modeFilter}
                onChange={(e) => setModeFilter(e.target.value as 'ALL' | PaymentMode)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-600 focus:outline-none"
              >
                <option value="ALL">All Modes</option>
                <option value="AUTOMATIC">Automatic API</option>
                <option value="MANUAL">Manual</option>
              </select>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setSearchQuery(searchInput.trim());
                }}
                className="flex items-center gap-1.5"
              >
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => {
                      setSearchInput(e.target.value);
                      if (!e.target.value.trim()) setSearchQuery('');
                    }}
                    placeholder="Search Payment ID, UID, TX..."
                    className="w-52 rounded-md border border-slate-300 py-1.5 pl-8 pr-2.5 font-mono-tabular text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Search
                </button>
              </form>
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3">Payment & User</th>
                    <th className="px-4 py-3">Package & Mode</th>
                    <th className="px-4 py-3">TX Ref & Proof</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Verification / Status</th>
                    <th className="px-4 py-3 text-right">Owner Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payments.map((pay) => {
                    const isPending = pay.status === 'PENDING';
                    const isPaid = pay.status === 'PAID' || pay.status === 'APPROVED';
                    return (
                      <tr key={pay.payment_code} className="hover:bg-slate-50/60">
                        <td className="px-4 py-3.5 align-top">
                          <div className="whitespace-nowrap font-mono-tabular font-semibold text-slate-900">
                            {pay.payment_code}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-600">
                            {pay.member_name || `User ${pay.user_id}`}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap font-mono-tabular text-[11px] text-slate-500">
                            <span>UID {pay.user_id}</span>
                            <span>·</span>
                            <span>{pay.created_at.slice(0, 10)}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className="whitespace-nowrap font-mono-tabular text-xs font-semibold text-slate-900">
                            {pay.plan_code || `Plan #${pay.plan_id}`} · {pay.purpose}
                          </div>
                          <div className="mt-1 whitespace-nowrap font-mono-tabular text-xs text-slate-700">
                            {pay.payment_mode} · {pay.gateway_code || pay.method_type}
                          </div>
                          {pay.promo_code && (
                            <div className="mt-0.5 font-mono-tabular text-[11px] text-indigo-700">
                              Promo: {pay.promo_code}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className="font-mono-tabular text-xs font-medium text-slate-900">
                            {pay.tx_reference ? `TX ${pay.tx_reference}` : pay.external_session_id || '—'}
                          </div>
                          <div className="mt-0.5 max-w-[220px] break-words text-xs text-slate-500">
                            {pay.proof_text || '—'}
                          </div>
                          {pay.internal_note && (
                            <div className="mt-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                              Note: {pay.internal_note}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right align-top whitespace-nowrap font-mono-tabular">
                          <div className="font-semibold text-slate-900">
                            {pay.amount_net.toFixed(2)} {pay.currency}
                          </div>
                          {pay.discount_amount > 0 && (
                            <div className="text-[11px] text-emerald-700">
                              -{pay.discount_amount.toFixed(2)} discount
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className={`text-xs font-semibold ${statusColorClass(pay.status)}`}>
                            {pay.status}
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                            Verify: {pay.verification_status}
                          </div>
                          {pay.refund_status !== 'NONE' && (
                            <div className="mt-0.5 font-mono-tabular text-[11px] font-semibold text-amber-700">
                              Refund: {pay.refund_status}
                            </div>
                          )}
                          {pay.review_note && (
                            <div className="mt-0.5 max-w-[180px] truncate text-[11px] text-slate-500">
                              {pay.review_note}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex flex-col items-end gap-1.5">
                            {(isPending || isPaid) && (
                              <input
                                type="text"
                                value={reviewNoteMap[pay.payment_code] || ''}
                                onChange={(e) =>
                                  setReviewNoteMap({
                                    ...reviewNoteMap,
                                    [pay.payment_code]: e.target.value,
                                  })
                                }
                                placeholder="Review / refund note..."
                                className="w-44 rounded border border-slate-200 px-2 py-1 text-xs text-slate-800 focus:border-indigo-600 focus:outline-none"
                              />
                            )}
                            <div className="flex flex-wrap justify-end gap-1">
                              {isPending && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyCode === pay.payment_code}
                                    onClick={() =>
                                      setConfirmModal({
                                        action: 'APPROVE',
                                        payment: pay,
                                        note: reviewNoteMap[pay.payment_code] || 'Verified by Bot Owner',
                                        revokeOnRefund: true,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                                  >
                                    <Check className="h-3 w-3" />
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyCode === pay.payment_code}
                                    onClick={() =>
                                      setConfirmModal({
                                        action: 'REQUEST_INFO',
                                        payment: pay,
                                        note: reviewNoteMap[pay.payment_code] || '',
                                        revokeOnRefund: true,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-indigo-200 px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
                                  >
                                    <MessageSquare className="h-3 w-3" />
                                    Ask Info
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyCode === pay.payment_code}
                                    onClick={() =>
                                      setConfirmModal({
                                        action: 'REJECT',
                                        payment: pay,
                                        note: reviewNoteMap[pay.payment_code] || '',
                                        revokeOnRefund: true,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-rose-200 px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
                                  >
                                    <X className="h-3 w-3" />
                                    Reject
                                  </button>
                                </>
                              )}
                              {isPaid && (
                                <button
                                  type="button"
                                  disabled={busyCode === pay.payment_code}
                                  onClick={() =>
                                    setConfirmModal({
                                      action: 'REFUND',
                                      payment: pay,
                                      note: reviewNoteMap[pay.payment_code] || 'Refunded by Owner',
                                      revokeOnRefund: true,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded border border-amber-300 px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Refund
                                </button>
                              )}
                              <button
                                type="button"
                                title="Internal Owner Note"
                                onClick={() =>
                                  setNoteModal({
                                    payment: pay,
                                    internalNote: pay.internal_note || '',
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
                              >
                                <StickyNote className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title="View User Payment History"
                                onClick={() => void handleOpenUserHistory(pay.user_id)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
                              >
                                <History className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!loading && payments.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-sm text-slate-500">
                        No payment transactions match the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: AUTOMATIC API GATEWAYS */}
      {subTab === 'gateways' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-600">
            <span className="font-semibold text-slate-900">Server-Side Security Policy:</span>{' '}
            API Secret Keys, Webhook Secrets, and Merchant Passwords are read exclusively from server environment variables (`process.env`) and never persisted in SQLite or sent to browsers. Webhook signatures and gateway verification calls execute strictly server-side.
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {gateways.map((gw) => (
              <div
                key={gw.gateway_code}
                className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-display text-base font-semibold text-slate-900">
                          {gw.display_name}
                        </h3>
                        <span className="font-mono-tabular text-xs font-semibold text-slate-500">
                          {gw.gateway_code}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono-tabular text-xs">
                        <span
                          className={
                            gw.is_enabled ? 'font-semibold text-emerald-700' : 'text-slate-500'
                          }
                        >
                          {gw.is_enabled ? 'ENABLED' : 'DISABLED'}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-700">{gw.mode} MODE</span>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-700">
                          {gw.currency} ({gw.min_amount}–{gw.max_amount})
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleGateway(gw)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                          gw.is_enabled
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {gw.is_enabled ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingGateway({
                            gateway_code: gw.gateway_code,
                            display_name: gw.display_name,
                            mode: gw.mode,
                            api_base_url: gw.api_base_url,
                            webhook_url: gw.webhook_url,
                            success_url: gw.success_url,
                            cancel_url: gw.cancel_url,
                            currency: gw.currency,
                            min_amount: gw.min_amount,
                            max_amount: gw.max_amount,
                            merchant_id: gw.merchant_id,
                            store_id: gw.store_id,
                            allowed_plan_codes: gw.allowed_plan_codes.join(', '),
                            instructions: gw.instructions,
                            is_enabled: gw.is_enabled,
                          })
                        }
                        className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Configure
                      </button>
                    </div>
                  </div>

                  <p className="mt-2.5 text-xs text-slate-600">{gw.instructions}</p>

                  <div className="mt-3 space-y-1.5 rounded-md border border-slate-100 bg-slate-50 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                        <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                        Server Credentials
                      </span>
                      <span
                        className={`font-mono-tabular font-semibold ${
                          gw.credentials_configured ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {gw.credentials_configured ? 'CONFIGURED' : 'MISSING ENV SECRETS'}
                      </span>
                    </div>
                    {gw.missing_env_vars.length > 0 && (
                      <div className="font-mono-tabular text-[11px] text-slate-600">
                        Required in env: {gw.missing_env_vars.join(', ')}
                      </div>
                    )}
                    <div className="font-mono-tabular text-[11px] text-slate-500 truncate">
                      Webhook: {gw.webhook_url || '—'}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-slate-500">
                      Packages:{' '}
                      {gw.allowed_plan_codes.length > 0
                        ? gw.allowed_plan_codes.join(', ')
                        : 'All Active Packages'}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: MANUAL PAYMENT METHODS CRUD */}
      {subTab === 'manual' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-slate-600">
              Configure custom Manual Payment Methods (bKash, Nagad, Rocket, Bank Transfer, Crypto, etc.). Only enabled methods matching a user&apos;s package appear in checkout.
            </div>
            <button
              type="button"
              onClick={() =>
                setManualModal({
                  id: null,
                  name: '',
                  method_code: '',
                  account_number: '',
                  account_type: 'Personal',
                  instructions: '',
                  reference_instructions: 'Submit Transaction ID and sender number.',
                  currency: 'BDT',
                  min_amount: 1,
                  max_amount: 5000,
                  require_proof: 1,
                  allowed_plan_codes: '',
                  is_enabled: 1,
                })
              }
              className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 sm:self-auto"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Manual Method
            </button>
          </div>

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3">Method & Code</th>
                    <th className="px-4 py-3">Account Details</th>
                    <th className="px-4 py-3">Instructions</th>
                    <th className="px-4 py-3">Currency / Limits</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {manualMethods.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3.5 align-top">
                        <div className="font-semibold text-slate-900">{m.name}</div>
                        <div className="mt-0.5 font-mono-tabular text-xs text-slate-500">
                          {m.method_code} · {m.account_type}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top font-mono-tabular text-xs text-slate-800">
                        {m.account_number}
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs text-slate-600">
                        <div className="max-w-xs">{m.instructions || '—'}</div>
                        <div className="mt-1 text-[11px] text-slate-500">
                          Ref prompt: {m.reference_instructions}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top font-mono-tabular text-xs text-slate-700">
                        <div>
                          {m.currency} ({m.min_amount}–{m.max_amount})
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          Proof: {m.require_proof ? 'Required' : 'Optional'}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          Plans:{' '}
                          {m.allowed_plan_codes.length > 0
                            ? m.allowed_plan_codes.join(', ')
                            : 'All'}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <span
                          className={`text-xs font-semibold ${
                            m.is_enabled ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {m.is_enabled ? 'ENABLED' : 'DISABLED'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right align-top">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleManualMethod(m)}
                            className="rounded border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                          >
                            {m.is_enabled ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setManualModal({
                                id: m.id,
                                name: m.name,
                                method_code: m.method_code,
                                account_number: m.account_number,
                                account_type: m.account_type,
                                instructions: m.instructions,
                                reference_instructions: m.reference_instructions,
                                currency: m.currency,
                                min_amount: m.min_amount,
                                max_amount: m.max_amount,
                                require_proof: m.require_proof,
                                allowed_plan_codes: m.allowed_plan_codes.join(', '),
                                is_enabled: m.is_enabled,
                              })
                            }
                            className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
                            title="Edit Method"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteManualMethod(m)}
                            className="rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50"
                            title="Delete Method"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {manualMethods.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-sm text-slate-500">
                        No manual payment methods configured yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: PAYMENT SETTINGS & OWNER NOTIFICATIONS */}
      {subTab === 'settings' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleSavePaymentSettings}
            className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7"
          >
            <h3 className="border-b border-slate-100 pb-3 font-display text-sm font-semibold text-slate-900">
              Global Payment Rules & Confirmation Messages
            </h3>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Active Payment Mode
                </label>
                <select
                  value={settingsDraft.payment_mode || 'BOTH'}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      payment_mode: e.target.value,
                      auto_payments_enabled: e.target.value === 'MANUAL' ? '0' : '1',
                      manual_payments_enabled: e.target.value === 'AUTOMATIC' ? '0' : '1',
                    })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                >
                  <option value="BOTH">Both Automatic API + Manual</option>
                  <option value="AUTOMATIC">Automatic API Only</option>
                  <option value="MANUAL">Manual Payment Only</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Default Checkout Mode
                </label>
                <select
                  value={settingsDraft.default_payment_mode || 'MANUAL'}
                  onChange={(e) =>
                    setSettingsDraft({ ...settingsDraft, default_payment_mode: e.target.value })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                >
                  <option value="MANUAL">Manual Payment</option>
                  <option value="AUTOMATIC">Automatic API Payment</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Allowed Currencies (comma-separated)
                </label>
                <input
                  type="text"
                  value={settingsDraft.allowed_currencies || 'USD,BDT,EUR'}
                  onChange={(e) =>
                    setSettingsDraft({ ...settingsDraft, allowed_currencies: e.target.value })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Session Timeout (Minutes)
                </label>
                <input
                  type="number"
                  min={5}
                  value={settingsDraft.payment_session_expiry_minutes || '30'}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      payment_session_expiry_minutes: e.target.value,
                    })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Global Min Purchase Amount
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={settingsDraft.payment_min_amount || '1'}
                  onChange={(e) =>
                    setSettingsDraft({ ...settingsDraft, payment_min_amount: e.target.value })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Global Max Purchase Amount
                </label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={settingsDraft.payment_max_amount || '5000'}
                  onChange={(e) =>
                    setSettingsDraft({ ...settingsDraft, payment_max_amount: e.target.value })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Payment Confirmation Message
              </label>
              <input
                type="text"
                value={settingsDraft.payment_confirmation_message || ''}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    payment_confirmation_message: e.target.value,
                  })
                }
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Payment Failed / Rejected Fallback Message
              </label>
              <input
                type="text"
                value={settingsDraft.payment_failed_message || ''}
                onChange={(e) =>
                  setSettingsDraft({ ...settingsDraft, payment_failed_message: e.target.value })
                }
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Refund Policy Summary
              </label>
              <textarea
                rows={2}
                value={settingsDraft.refund_policy_text || ''}
                onChange={(e) =>
                  setSettingsDraft({ ...settingsDraft, refund_policy_text: e.target.value })
                }
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settingsDraft.manual_require_proof !== '0'}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      manual_require_proof: e.target.checked ? '1' : '0',
                    })
                  }
                />
                Require Proof Note on Manual Payments
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settingsDraft.notify_user_payment_events !== '0'}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      notify_user_payment_events: e.target.checked ? '1' : '0',
                    })
                  }
                />
                User Payment Notifications
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settingsDraft.notify_owner_payment_events !== '0'}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      notify_owner_payment_events: e.target.checked ? '1' : '0',
                    })
                  }
                />
                Owner Security & Payment Alerts
              </label>
            </div>

            <button
              type="submit"
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              Save Payment Settings
            </button>
          </form>

          {/* Owner Notifications Feed */}
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white lg:col-span-5">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-indigo-600" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Owner Payment Alerts ({notifications.length})
                </h3>
              </div>
            </div>
            <div className="max-h-[480px] divide-y divide-slate-100 overflow-y-auto">
              {notifications.map((n) => (
                <div key={n.id} className="px-5 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-semibold ${
                        n.event_type.includes('SUSPICIOUS') ||
                        n.event_type.includes('DUPLICATE') ||
                        n.event_type.includes('FAILURE')
                          ? 'text-rose-700'
                          : n.event_type.includes('REFUND')
                            ? 'text-amber-700'
                            : 'text-slate-900'
                      }`}
                    >
                      {n.title}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-slate-400">
                      {n.created_at.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-600">{n.message}</div>
                </div>
              ))}
              {notifications.length === 0 && (
                <div className="px-5 py-8 text-center text-xs text-slate-500">
                  No owner payment notifications recorded yet.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 5: SEPARATE PAYMENT ANALYTICS */}
      {subTab === 'analytics' && analytics && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wider text-slate-500">Daily Verified</div>
              <div className="mt-1.5 font-mono-tabular text-xl font-semibold text-slate-900">
                ${analytics.daily_revenue.toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wider text-slate-500">Monthly Verified</div>
              <div className="mt-1.5 font-mono-tabular text-xl font-semibold text-slate-900">
                ${analytics.monthly_revenue.toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wider text-slate-500">Gross Revenue</div>
              <div className="mt-1.5 font-mono-tabular text-xl font-semibold text-slate-900">
                ${analytics.gross_revenue.toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wider text-slate-500">Refunds Issued</div>
              <div className="mt-1.5 font-mono-tabular text-xl font-semibold text-rose-700">
                -${analytics.refunded_amount.toFixed(2)} ({analytics.refunded_count})
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Gateway-wise Revenue */}
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Gateway & Method Breakdown
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 uppercase">
                      <th className="px-4 py-2.5">Gateway / Method</th>
                      <th className="px-4 py-2.5">Mode</th>
                      <th className="px-4 py-2.5 text-right">Paid Tx</th>
                      <th className="px-4 py-2.5 text-right">Refunded</th>
                      <th className="px-4 py-2.5 text-right">Net Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-tabular">
                    {analytics.gateway_breakdown.map((g) => (
                      <tr key={`${g.gateway_code}-${g.payment_mode}`}>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">
                          {g.gateway_code}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{g.payment_mode}</td>
                        <td className="px-4 py-2.5 text-right">{g.transactions}</td>
                        <td className="px-4 py-2.5 text-right text-rose-700">
                          ${g.refunded_amount.toFixed(2)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-emerald-700">
                          ${g.net_revenue.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Package-wise Revenue */}
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Package Revenue & Transaction Counts
                </h3>
              </div>
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-4 gap-2 rounded border border-slate-100 bg-slate-50 p-3 text-center font-mono-tabular text-xs">
                  <div>
                    <div className="text-slate-500">Successful</div>
                    <div className="mt-0.5 font-semibold text-emerald-700">
                      {analytics.successful_count}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Pending</div>
                    <div className="mt-0.5 font-semibold text-amber-700">
                      {analytics.pending_manual_count}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Failed</div>
                    <div className="mt-0.5 font-semibold text-rose-700">
                      {analytics.failed_count}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Refunded</div>
                    <div className="mt-0.5 font-semibold text-indigo-700">
                      {analytics.refunded_count}
                    </div>
                  </div>
                </div>

                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase">
                      <th className="py-2">Package</th>
                      <th className="py-2 text-right">Paid Orders</th>
                      <th className="py-2 text-right">Verified Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-tabular">
                    {analytics.package_breakdown.map((p) => (
                      <tr key={p.plan_code}>
                        <td className="py-2 font-semibold text-slate-900">{p.plan_code}</td>
                        <td className="py-2 text-right">{p.transactions}</td>
                        <td className="py-2 text-right font-semibold text-slate-900">
                          ${p.net_revenue.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL (Approve / Reject / Refund / Ask Info) */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="flex-1">
                <h3 className="font-display text-base font-bold text-slate-900">
                  Confirm {confirmModal.action.replace('_', ' ')} · {confirmModal.payment.payment_code}
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  User {confirmModal.payment.user_id} · {confirmModal.payment.plan_code} ·{' '}
                  <span className="font-mono-tabular font-semibold">
                    {confirmModal.payment.amount_net.toFixed(2)} {confirmModal.payment.currency}
                  </span>
                </p>

                <div className="mt-3">
                  <label className="block text-xs font-medium text-slate-700">
                    {confirmModal.action === 'REQUEST_INFO'
                      ? 'Message to User'
                      : 'Review / Audit Reason'}
                  </label>
                  <textarea
                    rows={2}
                    value={confirmModal.note}
                    onChange={(e) =>
                      setConfirmModal({ ...confirmModal, note: e.target.value })
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                {confirmModal.action === 'REFUND' && (
                  <label className="mt-2.5 inline-flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={confirmModal.revokeOnRefund}
                      onChange={(e) =>
                        setConfirmModal({
                          ...confirmModal,
                          revokeOnRefund: e.target.checked,
                        })
                      }
                    />
                    Revoke linked active subscription back to FREE
                  </label>
                )}

                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmModal(null)}
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busyCode === confirmModal.payment.payment_code}
                    onClick={() => void executeConfirmAction()}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium text-white ${
                      confirmModal.action === 'APPROVE'
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : confirmModal.action === 'REJECT'
                          ? 'bg-rose-600 hover:bg-rose-700'
                          : 'bg-slate-900 hover:bg-slate-800'
                    }`}
                  >
                    Confirm Action
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* INTERNAL NOTE MODAL */}
      {noteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5">
            <h3 className="font-display text-base font-bold text-slate-900">
              Owner Internal Note · {noteModal.payment.payment_code}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Private internal note visible only to Bot Owner.
            </p>
            <textarea
              rows={3}
              value={noteModal.internalNote}
              onChange={(e) =>
                setNoteModal({ ...noteModal, internalNote: e.target.value })
              }
              className="mt-3 w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              placeholder="Write verification context or bank reconciliation note..."
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteModal(null)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSaveInternalNote()}
                className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                Save Note
              </button>
            </div>
          </div>
        </div>
      )}

      {/* USER PAYMENT HISTORY MODAL */}
      {userHistoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                User Payment History · UID {userHistoryModal.userId}
              </h3>
              <button
                type="button"
                onClick={() => setUserHistoryModal(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 max-h-80 divide-y divide-slate-100 overflow-y-auto text-xs">
              {userHistoryModal.payments.map((p) => (
                <div key={p.payment_code} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="font-mono-tabular font-semibold text-slate-900">
                      {p.payment_code} · {p.plan_code} ({p.payment_mode})
                    </div>
                    <div className="text-slate-500">
                      {p.gateway_code || p.method_type} · TX {p.tx_reference || '—'} ·{' '}
                      {p.created_at.slice(0, 10)}
                    </div>
                  </div>
                  <div className="text-right font-mono-tabular">
                    <div className="font-semibold text-slate-900">
                      {p.amount_net.toFixed(2)} {p.currency}
                    </div>
                    <div className={statusColorClass(p.status)}>{p.status}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* EDIT GATEWAY MODAL */}
      {editingGateway && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveGateway}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                Configure {editingGateway.gateway_code} Gateway
              </h3>
              <button
                type="button"
                onClick={() => setEditingGateway(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">Display Name</label>
                <input
                  required
                  type="text"
                  value={editingGateway.display_name}
                  onChange={(e) =>
                    setEditingGateway({ ...editingGateway, display_name: e.target.value })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Mode</label>
                <select
                  value={editingGateway.mode}
                  onChange={(e) =>
                    setEditingGateway({
                      ...editingGateway,
                      mode: e.target.value as 'TEST' | 'LIVE',
                    })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="TEST">TEST / Sandbox</option>
                  <option value="LIVE">LIVE / Production</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">API Base URL (HTTPS)</label>
                <input
                  required
                  type="url"
                  value={editingGateway.api_base_url}
                  onChange={(e) =>
                    setEditingGateway({ ...editingGateway, api_base_url: e.target.value })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Webhook URL</label>
                <input
                  type="text"
                  value={editingGateway.webhook_url}
                  onChange={(e) =>
                    setEditingGateway({ ...editingGateway, webhook_url: e.target.value })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Success URL</label>
                <input
                  type="text"
                  value={editingGateway.success_url}
                  onChange={(e) =>
                    setEditingGateway({ ...editingGateway, success_url: e.target.value })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Cancel URL</label>
                <input
                  type="text"
                  value={editingGateway.cancel_url}
                  onChange={(e) =>
                    setEditingGateway({ ...editingGateway, cancel_url: e.target.value })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Currency</label>
                <input
                  type="text"
                  value={editingGateway.currency}
                  onChange={(e) =>
                    setEditingGateway({ ...editingGateway, currency: e.target.value.toUpperCase() })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Min Amount</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={editingGateway.min_amount}
                    onChange={(e) =>
                      setEditingGateway({
                        ...editingGateway,
                        min_amount: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 font-mono-tabular text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Max Amount</label>
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    value={editingGateway.max_amount}
                    onChange={(e) =>
                      setEditingGateway({
                        ...editingGateway,
                        max_amount: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 font-mono-tabular text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Merchant ID</label>
                <input
                  type="text"
                  value={editingGateway.merchant_id}
                  onChange={(e) =>
                    setEditingGateway({ ...editingGateway, merchant_id: e.target.value })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Store ID</label>
                <input
                  type="text"
                  value={editingGateway.store_id}
                  onChange={(e) =>
                    setEditingGateway({ ...editingGateway, store_id: e.target.value })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Package Availability (comma-separated codes, blank = all: {paidPlans.map((p) => p.plan_code).join(', ')})
              </label>
              <input
                type="text"
                value={editingGateway.allowed_plan_codes}
                onChange={(e) =>
                  setEditingGateway({
                    ...editingGateway,
                    allowed_plan_codes: e.target.value.toUpperCase(),
                  })
                }
                placeholder="BRONZE, GOLD, DIAMOND"
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Gateway Notes</label>
              <textarea
                rows={2}
                value={editingGateway.instructions}
                onChange={(e) =>
                  setEditingGateway({ ...editingGateway, instructions: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingGateway(null)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                Save Gateway
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADD / EDIT MANUAL METHOD MODAL */}
      {manualModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveManualMethod}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                {manualModal.id === null ? 'Add Manual Payment Method' : `Edit ${manualModal.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setManualModal(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">Method Name</label>
                <input
                  required
                  type="text"
                  value={manualModal.name}
                  onChange={(e) => setManualModal({ ...manualModal, name: e.target.value })}
                  placeholder="bKash Personal"
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Account Type</label>
                <input
                  required
                  type="text"
                  value={manualModal.account_type}
                  onChange={(e) =>
                    setManualModal({ ...manualModal, account_type: e.target.value })
                  }
                  placeholder="Personal / Merchant / Bank"
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">
                  Account Number / Wallet Address
                </label>
                <input
                  required
                  type="text"
                  value={manualModal.account_number}
                  onChange={(e) =>
                    setManualModal({ ...manualModal, account_number: e.target.value })
                  }
                  placeholder="+8801XXXXXXXXX or TRC20 address"
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Currency</label>
                <input
                  required
                  type="text"
                  value={manualModal.currency}
                  onChange={(e) =>
                    setManualModal({ ...manualModal, currency: e.target.value.toUpperCase() })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Min</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={manualModal.min_amount}
                    onChange={(e) =>
                      setManualModal({ ...manualModal, min_amount: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 font-mono-tabular text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Max</label>
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    value={manualModal.max_amount}
                    onChange={(e) =>
                      setManualModal({ ...manualModal, max_amount: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 font-mono-tabular text-xs"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Payment Instructions (shown to User at Checkout)
              </label>
              <textarea
                rows={2}
                value={manualModal.instructions}
                onChange={(e) =>
                  setManualModal({ ...manualModal, instructions: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Reference Prompt Instructions
              </label>
              <input
                type="text"
                value={manualModal.reference_instructions}
                onChange={(e) =>
                  setManualModal({ ...manualModal, reference_instructions: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Package Scope (comma-separated, blank = all)
              </label>
              <input
                type="text"
                value={manualModal.allowed_plan_codes}
                onChange={(e) =>
                  setManualModal({
                    ...manualModal,
                    allowed_plan_codes: e.target.value.toUpperCase(),
                  })
                }
                placeholder="BRONZE, GOLD, DIAMOND"
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
              />
            </div>

            <div className="flex items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(manualModal.require_proof)}
                  onChange={(e) =>
                    setManualModal({
                      ...manualModal,
                      require_proof: e.target.checked ? 1 : 0,
                    })
                  }
                />
                Require Proof Note
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(manualModal.is_enabled)}
                  onChange={(e) =>
                    setManualModal({
                      ...manualModal,
                      is_enabled: e.target.checked ? 1 : 0,
                    })
                  }
                />
                Enabled
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setManualModal(null)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                Save Method
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
