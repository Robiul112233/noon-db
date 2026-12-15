import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Gift,
  Globe,
  RefreshCw,
  RotateCcw,
  Share2,
  Sparkles,
  Tag,
  Wallet,
  Zap,
} from 'lucide-react';
import {
  premiumApi,
  type MemberPaymentOptionsResponse,
  type MemberPortalResponse,
  type SessionInfo,
} from '../services/api';
import type {
  PaymentMode,
  PremiumPayment,
  PremiumPlan,
  UpgradeQuote,
} from '../types/premium';

interface MemberPortalViewProps {
  actorId: number;
  members: SessionInfo['members'];
  plans: PremiumPlan[];
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function MemberPortalView({
  actorId,
  members,
  plans,
  onNotify,
}: MemberPortalViewProps) {
  const [selectedUserId, setSelectedUserId] = useState<number>(1004);
  const [portal, setPortal] = useState<MemberPortalResponse | null>(null);
  const [paymentOptions, setPaymentOptions] =
    useState<MemberPaymentOptionsResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const paidPlans = plans.filter((p) => p.plan_code !== 'FREE' && p.status === 'ACTIVE');
  const [targetPlanCode, setTargetPlanCode] = useState<string>(
    paidPlans[0]?.plan_code || 'BRONZE',
  );
  const [quote, setQuote] = useState<UpgradeQuote | null>(null);

  const [checkoutMode, setCheckoutMode] = useState<PaymentMode>('MANUAL');
  const [selectedGatewayCode, setSelectedGatewayCode] = useState<string>('STRIPE');
  const [selectedMethodCode, setSelectedMethodCode] = useState<string>('');
  const [activeAutoPayment, setActiveAutoPayment] = useState<PremiumPayment | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);

  const [txRef, setTxRef] = useState('');
  const [proofText, setProofText] = useState('');
  const [checkoutPromo, setCheckoutPromo] = useState('');

  const [promoInput, setPromoInput] = useState('');
  const [giftInput, setGiftInput] = useState('');
  const [refInput, setRefInput] = useState('');
  const [otpCountry, setOtpCountry] = useState('+971');
  const [lastOtpMessage, setLastOtpMessage] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const loadPortal = useCallback(async () => {
    setLoading(true);
    try {
      const res = await premiumApi.getMemberPortal(actorId, selectedUserId);
      setPortal(res);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load member portal.');
    } finally {
      setLoading(false);
    }
  }, [actorId, selectedUserId, onNotify]);

  useEffect(() => {
    void loadPortal();
  }, [loadPortal]);

  useEffect(() => {
    if (!targetPlanCode && paidPlans.length > 0) {
      setTargetPlanCode(paidPlans[0].plan_code);
    }
  }, [paidPlans, targetPlanCode]);

  useEffect(() => {
    if (!targetPlanCode) return;
    Promise.all([
      premiumApi.getUpgradeQuote(actorId, selectedUserId, targetPlanCode),
      premiumApi.getMemberPaymentOptions(actorId, selectedUserId, targetPlanCode),
    ])
      .then(([quoteRes, optRes]) => {
        setQuote(quoteRes.quote);
        setPaymentOptions(optRes);
        setCheckoutMode((prev) => {
          if (prev === 'AUTOMATIC' && optRes.autoEnabled) return 'AUTOMATIC';
          if (prev === 'MANUAL' && optRes.manualEnabled) return 'MANUAL';
          return optRes.defaultPaymentMode;
        });
        setSelectedGatewayCode((prev) =>
          optRes.gateways.length > 0 && !optRes.gateways.some((g) => g.gateway_code === prev)
            ? optRes.gateways[0].gateway_code
            : prev,
        );
        setSelectedMethodCode((prev) =>
          optRes.manualMethods.length > 0 &&
          !optRes.manualMethods.some((m) => m.method_code === prev)
            ? optRes.manualMethods[0].method_code
            : prev,
        );
      })
      .catch(() => {
        setQuote(null);
      });
  }, [actorId, selectedUserId, targetPlanCode, portal?.card.plan_code]);

  const handleSimulateOtp = async () => {
    try {
      const res = await premiumApi.simulateOtpOperation(actorId, selectedUserId, otpCountry);
      setLastOtpMessage({
        ok: res.allowed,
        text: res.allowed
          ? `OTP verified (${otpCountry}). Atomic quota billed: ${res.used_today}/${res.daily_limit} used (${res.remaining} left).`
          : `DAILY LIMIT REACHED (${res.used_today}/${res.daily_limit}). Upgrade plan or wait for midnight ${res.timezone} reset.`,
      });
      await loadPortal();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Simulation failed.');
    }
  };

  const handleStartAutomaticCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGatewayCode) {
      onNotify('error', 'Select an enabled payment gateway.');
      return;
    }
    setAutoBusy(true);
    try {
      const res = await premiumApi.initiateAutomaticPayment(actorId, selectedUserId, {
        planCode: targetPlanCode,
        gatewayCode: selectedGatewayCode,
        promoCode: checkoutPromo.trim() || null,
      });
      setActiveAutoPayment(res.payment);
      onNotify(
        'success',
        `Checkout session ${res.payment.payment_code} created. Complete payment at the gateway link — activation triggers automatically upon server verification.`,
      );
      await loadPortal();
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Failed to initiate automatic checkout.',
      );
    } finally {
      setAutoBusy(false);
    }
  };

  const handleVerifyAutomaticPayment = async (paymentCode: string) => {
    setAutoBusy(true);
    try {
      const res = await premiumApi.verifyAutomaticPayment(
        actorId,
        selectedUserId,
        paymentCode,
      );
      onNotify(res.ok ? 'success' : 'error', res.message);
      setActiveAutoPayment(res.payment);
      await loadPortal();
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Server-side verification failed.',
      );
    } finally {
      setAutoBusy(false);
    }
  };

  const handleSubmitManualPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await premiumApi.submitMemberPayment(actorId, selectedUserId, {
        planCode: targetPlanCode,
        methodName: selectedMethodCode,
        txReference: txRef.trim(),
        proofText: proofText.trim(),
        promoCode: checkoutPromo.trim() || null,
      });
      onNotify(
        'success',
        `Manual payment ${res.payment.payment_code} submitted (${res.payment.amount_net.toFixed(2)} ${res.payment.currency}) — awaiting Owner approval.`,
      );
      setTxRef('');
      setProofText('');
      await loadPortal();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Payment submission failed.');
    }
  };

  const handleRequestRefund = async (paymentCode: string) => {
    try {
      const res = await premiumApi.requestRefundByUser(
        actorId,
        selectedUserId,
        paymentCode,
        'Member requested refund via portal',
      );
      onNotify('success', res.message);
      await loadPortal();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Refund request failed.');
    }
  };

  const handleStartTrial = async () => {
    try {
      const res = await premiumApi.startTrial(actorId, selectedUserId);
      onNotify(res.ok ? 'success' : 'error', res.message);
      await loadPortal();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to start trial.');
    }
  };

  const handleRedeemPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await premiumApi.redeemPromo(actorId, selectedUserId, promoInput);
      onNotify(res.ok ? 'success' : 'error', res.message);
      if (res.ok) setPromoInput('');
      await loadPortal();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to redeem promo.');
    }
  };

  const handleRedeemGift = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await premiumApi.redeemGift(actorId, selectedUserId, giftInput);
      onNotify(res.ok ? 'success' : 'error', res.message);
      if (res.ok) setGiftInput('');
      await loadPortal();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to redeem gift.');
    }
  };

  const handleLinkReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await premiumApi.linkReferral(actorId, selectedUserId, refInput);
      onNotify(res.ok ? 'success' : 'error', res.message);
      if (res.ok) setRefInput('');
      await loadPortal();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to link referral.');
    }
  };

  const card = portal?.card;
  const activeManualMethod = paymentOptions?.manualMethods.find(
    (m) => m.method_code === selectedMethodCode,
  );
  const activeGateway = paymentOptions?.gateways.find(
    (g) => g.gateway_code === selectedGatewayCode,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Bot Member Portal & Dual-Mode Checkout
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Inspect membership cards, simulate Noon OTP quota billing, and purchase packages via Automatic API Gateways or Owner-configured Manual Methods.
          </p>
        </div>

        <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
          <label htmlFor="member-select" className="shrink-0 text-xs font-medium text-slate-600">
            Inspect Member:
          </label>
          <select
            id="member-select"
            value={selectedUserId}
            onChange={(e) => {
              setSelectedUserId(Number(e.target.value));
              setLastOtpMessage(null);
              setActiveAutoPayment(null);
            }}
            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none sm:flex-none"
          >
            {members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.user_id} · {m.name} ({m.role_label})
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && !card ? (
        <div className="h-44 rounded-lg border border-slate-200 bg-white animate-pulse" />
      ) : card ? (
        <>
          {/* Membership Card + Live OTP Billing Simulator */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
                    Active Telegram Membership · UID {card.user_id}
                  </div>
                  <div className="mt-1 flex items-center gap-2.5">
                    <span className="font-display text-2xl font-bold text-slate-900">
                      {card.plan_name}
                    </span>
                    <span className="font-mono-tabular text-xs font-semibold text-indigo-700">
                      {card.plan_code}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span
                      className={`text-xs font-semibold ${
                        card.status === 'ACTIVE' ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {card.status}
                    </span>
                  </div>
                </div>

                <div className="text-right font-mono-tabular text-xs text-slate-600">
                  <div>
                    Expires:{' '}
                    <span className="font-semibold text-slate-900">
                      {card.expires_at ? card.expires_at.slice(0, 10) : 'Never'}
                    </span>
                  </div>
                  <div className="mt-0.5">
                    {card.remaining_days !== null
                      ? `${card.remaining_days} days left`
                      : 'Lifetime validity'}
                  </div>
                </div>
              </div>

              <div className="mt-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">
                    Daily OTP Operations ({card.timezone})
                  </span>
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    {card.used_today} / {card.daily_limit} used · {card.remaining_today} remaining
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded bg-slate-100">
                  <div
                    className={`h-full transition-all ${
                      card.remaining_today === 0 ? 'bg-rose-600' : 'bg-indigo-600'
                    }`}
                    style={{ width: `${Math.min(100, card.usage_percent)}%` }}
                  />
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-3 border-t border-slate-100 pt-4 text-xs">
                <div>
                  <div className="text-slate-500">Referral Code</div>
                  <div className="mt-0.5 font-mono-tabular font-semibold text-slate-900">
                    {card.referral_code}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Qualified Referrals</div>
                  <div className="mt-0.5 font-mono-tabular font-semibold text-slate-900">
                    {card.qualified_referrals} (+{card.reward_days_earned}d earned)
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Free Trial Status</div>
                  <div className="mt-0.5 font-semibold text-slate-900">
                    {card.trial_used ? 'Used' : 'Eligible'}
                  </div>
                </div>
              </div>
            </div>

            {/* Noon OTP Simulator */}
            <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Noon OTP Atomic Billing Hook
                  </h3>
                  <span className="font-mono-tabular text-xs text-slate-500">
                    {portal.settings.billing_point}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Simulates <code className="font-mono-tabular">consume_quota_atomic()</code> inside <code className="font-mono-tabular">run_noon_automation</code>. Hard-blocks once daily quota hits zero.
                </p>

                <div className="mt-4 flex items-center gap-2">
                  <select
                    value={otpCountry}
                    onChange={(e) => setOtpCountry(e.target.value)}
                    className="rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                  >
                    <option value="+971">UAE (+971)</option>
                    <option value="+966">KSA (+966)</option>
                    <option value="+20">Egypt (+20)</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleSimulateOtp()}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                  >
                    <Zap className="h-4 w-4" />
                    Simulate OTP Operation
                  </button>
                </div>

                {lastOtpMessage && (
                  <div
                    className={`mt-3 flex items-start gap-2 rounded-md border p-3 text-xs ${
                      lastOtpMessage.ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-rose-200 bg-rose-50 text-rose-900'
                    }`}
                  >
                    {lastOtpMessage.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    )}
                    <span>{lastOtpMessage.text}</span>
                  </div>
                )}
              </div>

              {!card.trial_used && portal.settings.trial_enabled === '1' && (
                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                  <div className="text-xs text-slate-600">
                    One-time <span className="font-semibold text-slate-900">{portal.settings.trial_duration_days}-day {portal.settings.trial_plan_code}</span> trial available
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleStartTrial()}
                    className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Start Free Trial
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Dual-Mode Upgrade Checkout + Redemptions */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-indigo-600" />
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Dual-Mode Package Checkout
                  </h3>
                </div>
                {quote && (
                  <span className="font-mono-tabular text-xs font-semibold text-slate-900">
                    Net Due: ${quote.net_price.toFixed(2)} {quote.currency}
                    {quote.proration_credit > 0
                      ? ` (Proration -$${quote.proration_credit.toFixed(2)})`
                      : ''}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Select Package
                  </label>
                  <select
                    value={targetPlanCode}
                    onChange={(e) => {
                      setTargetPlanCode(e.target.value);
                      setActiveAutoPayment(null);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                  >
                    {paidPlans.map((p) => (
                      <option key={p.plan_code} value={p.plan_code}>
                        {p.plan_code} · ${p.price.toFixed(2)} ({p.daily_limit}/day)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Optional Promo Code
                  </label>
                  <input
                    type="text"
                    value={checkoutPromo}
                    onChange={(e) => setCheckoutPromo(e.target.value.toUpperCase())}
                    placeholder="GOLD20"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm uppercase text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Payment Mode Switcher */}
              {paymentOptions && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!paymentOptions.autoEnabled}
                    onClick={() => setCheckoutMode('AUTOMATIC')}
                    className={`flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${
                      checkoutMode === 'AUTOMATIC'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    } disabled:cursor-not-allowed disabled:opacity-40`}
                  >
                    <Globe className="h-3.5 w-3.5" />
                    Automatic API ({paymentOptions.gateways.length})
                  </button>
                  <button
                    type="button"
                    disabled={!paymentOptions.manualEnabled}
                    onClick={() => setCheckoutMode('MANUAL')}
                    className={`flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${
                      checkoutMode === 'MANUAL'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    } disabled:cursor-not-allowed disabled:opacity-40`}
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    Manual Payment ({paymentOptions.manualMethods.length})
                  </button>
                </div>
              )}

              {/* AUTOMATIC API CHECKOUT */}
              {checkoutMode === 'AUTOMATIC' ? (
                <form onSubmit={handleStartAutomaticCheckout} className="space-y-3">
                  {paymentOptions && paymentOptions.gateways.length === 0 ? (
                    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      No automatic gateways are enabled for {targetPlanCode}. Switch to Manual Payment or enable a gateway in Owner Console.
                    </div>
                  ) : (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Choose Automatic Payment Gateway
                        </label>
                        <select
                          value={selectedGatewayCode}
                          onChange={(e) => setSelectedGatewayCode(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                        >
                          {(paymentOptions?.gateways || []).map((g) => (
                            <option key={g.gateway_code} value={g.gateway_code}>
                              {g.display_name} ({g.mode}) ·{' '}
                              {g.credentials_configured ? 'API Ready' : 'Server Env Pending'}
                            </option>
                          ))}
                        </select>
                      </div>

                      {activeGateway && (
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 space-y-1">
                          <div className="flex items-center justify-between font-medium text-slate-800">
                            <span>{activeGateway.display_name}</span>
                            <span
                              className={`font-mono-tabular ${
                                activeGateway.credentials_configured
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {activeGateway.credentials_configured
                                ? 'Live/Test Keys Ready'
                                : `Requires ${activeGateway.missing_env_vars.join(', ')}`}
                            </span>
                          </div>
                          <div>{activeGateway.instructions}</div>
                          <div className="font-mono-tabular text-[11px] text-slate-500">
                            Server-verified only — returning from URL alone does not activate Premium.
                          </div>
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={autoBusy || !selectedGatewayCode}
                        className="w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {autoBusy ? 'Contacting Gateway API...' : 'Initiate Official Gateway Checkout'}
                      </button>

                      {activeAutoPayment && (
                        <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950 space-y-2">
                          <div className="flex items-center justify-between font-mono-tabular font-semibold">
                            <span>Order {activeAutoPayment.payment_code}</span>
                            <span>{activeAutoPayment.status}</span>
                          </div>
                          {activeAutoPayment.checkout_url && (
                            <a
                              href={activeAutoPayment.checkout_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 font-medium text-indigo-700 underline"
                            >
                              Open Official Payment Page
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                          <div>
                            <button
                              type="button"
                              disabled={autoBusy}
                              onClick={() =>
                                void handleVerifyAutomaticPayment(activeAutoPayment.payment_code)
                              }
                              className="inline-flex items-center gap-1.5 rounded border border-indigo-300 bg-white px-2.5 py-1 text-xs font-medium text-indigo-800 hover:bg-indigo-100"
                            >
                              <RefreshCw className="h-3 w-3" />
                              Verify Payment Server-Side
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </form>
              ) : (
                /* MANUAL PAYMENT CHECKOUT */
                <form onSubmit={handleSubmitManualPayment} className="space-y-3">
                  {paymentOptions && paymentOptions.manualMethods.length === 0 ? (
                    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      No manual payment methods are currently enabled for {targetPlanCode}.
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-slate-700">
                            Manual Payment Method
                          </label>
                          <select
                            value={selectedMethodCode}
                            onChange={(e) => setSelectedMethodCode(e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                          >
                            {(paymentOptions?.manualMethods || []).map((m) => (
                              <option key={m.method_code} value={m.method_code}>
                                {m.name} ({m.account_type})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700">
                            Transaction Reference (TX ID)
                          </label>
                          <input
                            required
                            type="text"
                            value={txRef}
                            onChange={(e) => setTxRef(e.target.value)}
                            placeholder="TX-994411"
                            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                          />
                        </div>
                      </div>

                      {activeManualMethod && (
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between font-semibold text-slate-900">
                            <span>
                              {activeManualMethod.name} ({activeManualMethod.account_type})
                            </span>
                            <span className="font-mono-tabular text-indigo-700">
                              {activeManualMethod.account_number}
                            </span>
                          </div>
                          <div className="text-slate-600">{activeManualMethod.instructions}</div>
                          <div className="text-[11px] text-slate-500">
                            {activeManualMethod.reference_instructions} · Limits:{' '}
                            {activeManualMethod.min_amount}–{activeManualMethod.max_amount}{' '}
                            {activeManualMethod.currency}
                          </div>
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Payment Proof / Sender Note{' '}
                          {activeManualMethod?.require_proof ? '(Required)' : '(Optional)'}
                        </label>
                        <input
                          required={Boolean(activeManualMethod?.require_proof ?? 1)}
                          type="text"
                          value={proofText}
                          onChange={(e) => setProofText(e.target.value)}
                          placeholder="Sender number, timestamp, or receipt note"
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={!selectedMethodCode}
                        className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        Submit Manual Payment for Owner Review
                      </button>
                    </>
                  )}
                </form>
              )}
            </div>

            {/* Quick Redemptions */}
            <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
              <h3 className="border-b border-slate-100 pb-3 font-display text-sm font-semibold text-slate-900">
                Redeem Promo, Gift or Referral
              </h3>

              <form onSubmit={handleRedeemPromo} className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <Tag className="h-3.5 w-3.5 text-indigo-600" />
                  Promo Code (Bonus Days / Trial / Validation)
                </label>
                <div className="flex gap-2">
                  <input
                    required
                    type="text"
                    value={promoInput}
                    onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                    placeholder="WELCOME3"
                    className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 font-mono-tabular text-sm uppercase text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Redeem
                  </button>
                </div>
              </form>

              <form onSubmit={handleRedeemGift} className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <Gift className="h-3.5 w-3.5 text-emerald-600" />
                  Gift Code
                </label>
                <div className="flex gap-2">
                  <input
                    required
                    type="text"
                    value={giftInput}
                    onChange={(e) => setGiftInput(e.target.value.toUpperCase())}
                    placeholder="GIFT-DEMO104"
                    className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 font-mono-tabular text-sm uppercase text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Claim
                  </button>
                </div>
              </form>

              <form onSubmit={handleLinkReferral} className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <Share2 className="h-3.5 w-3.5 text-slate-600" />
                  Link Inviter Referral Code
                </label>
                <div className="flex gap-2">
                  <input
                    required
                    type="text"
                    value={refInput}
                    onChange={(e) => setRefInput(e.target.value.toUpperCase())}
                    placeholder="REF1001"
                    className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 font-mono-tabular text-sm uppercase text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Link
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Member Payments & Notifications */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  My Payment History ({portal.payments.length})
                </h3>
              </div>
              <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto">
                {portal.payments.map((p) => {
                  const canRefund =
                    (p.status === 'PAID' || p.status === 'APPROVED') &&
                    p.refund_status === 'NONE';
                  return (
                    <div
                      key={p.payment_code}
                      className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs"
                    >
                      <div>
                        <div className="font-mono-tabular font-semibold text-slate-900">
                          {p.payment_code} · {p.plan_code} ({p.payment_mode})
                        </div>
                        <div className="text-slate-500">
                          {p.gateway_code || p.method_type} · TX {p.tx_reference || '—'} ·{' '}
                          {p.status}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 font-mono-tabular">
                        <span className="font-semibold text-slate-900">
                          ${p.amount_net.toFixed(2)}
                        </span>
                        {canRefund && (
                          <button
                            type="button"
                            onClick={() => void handleRequestRefund(p.payment_code)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-sans font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Request Refund
                          </button>
                        )}
                        {p.refund_status === 'REQUESTED' && (
                          <span className="text-[11px] font-semibold text-amber-700">
                            Refund Pending
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
                {portal.payments.length === 0 && (
                  <div className="px-5 py-6 text-center text-xs text-slate-500">
                    No payments recorded yet for UID {card.user_id}.
                  </div>
                )}
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3.5">
                <Bell className="h-4 w-4 text-indigo-600" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Payment Notifications ({portal.notifications.length})
                </h3>
              </div>
              <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto">
                {portal.notifications.map((n) => (
                  <div key={n.id} className="px-5 py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{n.title}</span>
                      <span className="font-mono-tabular text-[11px] text-slate-400">
                        {n.created_at.slice(0, 16).replace('T', ' ')}
                      </span>
                    </div>
                    <div className="mt-0.5 text-slate-600">{n.message}</div>
                  </div>
                ))}
                {portal.notifications.length === 0 && (
                  <div className="px-5 py-6 text-center text-xs text-slate-500">
                    No payment notifications yet.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Usage & Subscription History */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Recent OTP Usage Logs ({portal.usageHistory.length})
                </h3>
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                {portal.usageHistory.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between px-5 py-2.5 font-mono-tabular text-xs"
                  >
                    <span className="text-slate-900">
                      {u.operation_type} · {u.billing_point}
                    </span>
                    <span className={u.status === 'CONSUMED' ? 'text-emerald-700' : 'text-rose-700'}>
                      {u.status} · {u.created_at.slice(11, 19)} UTC
                    </span>
                  </div>
                ))}
                {portal.usageHistory.length === 0 && (
                  <div className="px-5 py-6 text-center text-xs text-slate-500">
                    No OTP usage logged yet for UID {card.user_id}.
                  </div>
                )}
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Subscription Ledger ({portal.subHistory.length})
                </h3>
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                {portal.subHistory.map((h) => (
                  <div key={h.id} className="px-5 py-2.5 text-xs">
                    <div className="flex items-center justify-between font-mono-tabular">
                      <span className="font-semibold text-slate-900">
                        {h.action} · {h.old_plan_code || '—'} → {h.new_plan_code || '—'}
                      </span>
                      <span className="text-slate-500">
                        {h.created_at.slice(0, 10)}
                      </span>
                    </div>
                    {h.details && <div className="mt-0.5 text-slate-600">{h.details}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
