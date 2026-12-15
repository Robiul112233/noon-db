import { useState } from 'react';
import { Gift, Power, Share2, Tag } from 'lucide-react';
import { premiumApi } from '../services/api';
import type {
  GiftSubscription,
  PremiumPlan,
  PromoCode,
  PromoDiscountType,
  ReferralRecord,
} from '../types/premium';

interface GrowthToolsViewProps {
  actorId: number;
  promos: PromoCode[];
  gifts: GiftSubscription[];
  referrals: ReferralRecord[];
  plans: PremiumPlan[];
  onRefresh: () => Promise<void>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function GrowthToolsView({
  actorId,
  promos,
  gifts,
  referrals,
  plans,
  onRefresh,
  onNotify,
}: GrowthToolsViewProps) {
  const [promoCode, setPromoCode] = useState('');
  const [discountType, setDiscountType] = useState<PromoDiscountType>('PERCENT');
  const [discountValue, setDiscountValue] = useState('25');
  const [applicablePlan, setApplicablePlan] = useState('');
  const [maxUses, setMaxUses] = useState('100');
  const [perUserLimit, setPerUserLimit] = useState('1');
  const [daysValid, setDaysValid] = useState('30');

  const [giftRecipientId, setGiftRecipientId] = useState('1004');
  const [giftPlanCode, setGiftPlanCode] = useState(
    plans.find((p) => p.plan_code !== 'FREE')?.plan_code || 'GOLD',
  );
  const [giftDays, setGiftDays] = useState('14');

  const paidPlans = plans.filter((p) => p.plan_code !== 'FREE' && p.status !== 'ARCHIVED');
  const resolvedGiftPlanCode = paidPlans.some((p) => p.plan_code === giftPlanCode)
    ? giftPlanCode
    : paidPlans[0]?.plan_code || 'GOLD';

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await premiumApi.createPromo(actorId, {
        code: promoCode.trim().toUpperCase(),
        discountType,
        discountValue: Number(discountValue),
        applicablePlanCode: applicablePlan || null,
        maxUses: Number(maxUses),
        perUserLimit: Number(perUserLimit),
        daysValid: daysValid.trim() === '' ? null : Number(daysValid),
      });
      onNotify('success', `Created promo code ${res.promo.code}.`);
      setPromoCode('');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to create promo.');
    }
  };

  const handleTogglePromo = async (code: string) => {
    try {
      const res = await premiumApi.togglePromo(actorId, code);
      onNotify(
        'success',
        `Promo ${res.promo.code} is now ${res.promo.is_active ? 'ACTIVE' : 'DISABLED'}.`,
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to toggle promo.');
    }
  };

  const handleGrantGift = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await premiumApi.grantFreeGift(actorId, {
        recipientId: Number(giftRecipientId),
        planCode: resolvedGiftPlanCode,
        durationDays: Number(giftDays),
      });
      onNotify(
        'success',
        `Issued gift ${res.gift.gift_code} for user ${res.gift.recipient_id}.`,
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to issue gift.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
          Promo Codes, Gifts & Referrals
        </h2>
        <p className="mt-0.5 text-sm text-slate-500">
          Issue promotional discounts, owner-funded gift memberships, and track referral reward thresholds.
        </p>
      </div>

      {/* Create Promo & Grant Gift Forms */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleCreatePromo}
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Tag className="h-4 w-4 text-indigo-600" />
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Create Promo Code
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Code</label>
              <input
                required
                type="text"
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                placeholder="VIP50"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm uppercase text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Discount Type
              </label>
              <select
                value={discountType}
                onChange={(e) => setDiscountType(e.target.value as PromoDiscountType)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                <option value="PERCENT">Percentage (%)</option>
                <option value="FIXED">Fixed Amount ($)</option>
                <option value="BONUS_DAYS">Bonus Days</option>
                <option value="FREE_TRIAL">Free Trial Days</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Value</label>
              <input
                required
                min="1"
                step="0.01"
                type="number"
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Restrict to Plan
              </label>
              <select
                value={applicablePlan}
                onChange={(e) => setApplicablePlan(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                <option value="">All Plans</option>
                {paidPlans.map((p) => (
                  <option key={p.plan_code} value={p.plan_code}>
                    {p.plan_code}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Max Uses / Per User
              </label>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <input
                  required
                  min="1"
                  type="number"
                  value={maxUses}
                  onChange={(e) => setMaxUses(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
                <input
                  required
                  min="1"
                  type="number"
                  value={perUserLimit}
                  onChange={(e) => setPerUserLimit(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Valid For (Days)
              </label>
              <input
                min="1"
                type="number"
                value={daysValid}
                onChange={(e) => setDaysValid(e.target.value)}
                placeholder="No expiry"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Publish Promo Code
          </button>
        </form>

        <form
          onSubmit={handleGrantGift}
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Gift className="h-4 w-4 text-emerald-600" />
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Grant Owner-Funded Gift Code
            </h3>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Recipient Telegram User ID
              </label>
              <input
                required
                type="number"
                value={giftRecipientId}
                onChange={(e) => setGiftRecipientId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Gift Plan
                </label>
                <select
                  value={resolvedGiftPlanCode}
                  onChange={(e) => setGiftPlanCode(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                >
                  {paidPlans.map((p) => (
                    <option key={p.plan_code} value={p.plan_code}>
                      {p.plan_code} · {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Duration (Days)
                </label>
                <input
                  required
                  min="1"
                  type="number"
                  value={giftDays}
                  onChange={(e) => setGiftDays(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Generate Gift Code
          </button>
        </form>
      </div>

      {/* Promo Codes Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Promo Codes ({promos.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium uppercase tracking-wider text-slate-500">
                <th className="px-5 py-2.5">Code</th>
                <th className="px-5 py-2.5">Benefit</th>
                <th className="px-5 py-2.5">Plan Scope</th>
                <th className="px-5 py-2.5 text-right">Usage</th>
                <th className="px-5 py-2.5">Status</th>
                <th className="px-5 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {promos.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3 font-mono-tabular font-semibold text-slate-900">
                    {p.code}
                  </td>
                  <td className="px-5 py-3 font-mono-tabular text-slate-700">
                    {p.discount_type} · {p.discount_value}
                  </td>
                  <td className="px-5 py-3 font-mono-tabular text-xs text-slate-600">
                    {p.applicable_plan_code || 'ALL PLANS'}
                  </td>
                  <td className="px-5 py-3 text-right font-mono-tabular text-slate-700">
                    {p.used_count} / {p.max_uses}
                  </td>
                  <td className="px-5 py-3">
                    <span
                      className={`text-xs font-semibold ${
                        p.is_active ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {p.is_active ? 'ACTIVE' : 'DISABLED'}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleTogglePromo(p.code)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Power className="h-3.5 w-3.5" />
                      {p.is_active ? 'Disable' : 'Enable'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Gifts & Referrals Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Gift Subscriptions ({gifts.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {gifts.map((g) => (
              <div key={g.gift_code} className="flex items-center justify-between px-5 py-3 text-sm">
                <div>
                  <div className="font-mono-tabular font-semibold text-slate-900">
                    {g.gift_code}
                  </div>
                  <div className="font-mono-tabular text-xs text-slate-500">
                    To UID {g.recipient_id} · {g.plan_code || `Plan #${g.plan_id}`} · {g.duration_days}d
                  </div>
                </div>
                <span
                  className={`text-xs font-semibold ${
                    g.status === 'PENDING'
                      ? 'text-amber-700'
                      : g.status === 'REDEEMED'
                        ? 'text-emerald-700'
                        : 'text-slate-500'
                  }`}
                >
                  {g.status}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3.5">
            <Share2 className="h-4 w-4 text-slate-500" />
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Referral Leaderboard ({referrals.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {referrals.map((r) => (
              <div key={r.id} className="flex items-center justify-between px-5 py-3 text-sm">
                <div>
                  <div className="font-mono-tabular font-semibold text-slate-900">
                    {r.ref_code}
                  </div>
                  <div className="font-mono-tabular text-xs text-slate-500">
                    UID {r.user_id}
                    {r.referred_by ? ` · Referred by ${r.referred_by}` : ''}
                  </div>
                </div>
                <div className="text-right font-mono-tabular text-xs">
                  <div className="font-semibold text-slate-900">
                    {r.qualified_count} qualified
                  </div>
                  <div className="text-emerald-700">+{r.reward_days_earned} reward days</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
