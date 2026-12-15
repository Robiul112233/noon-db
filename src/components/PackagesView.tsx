import { useState } from 'react';
import { Archive, Copy, Edit3, Plus, Power, X } from 'lucide-react';
import { premiumApi } from '../services/api';
import type { PremiumPlan } from '../types/premium';

interface PackagesViewProps {
  actorId: number;
  plans: PremiumPlan[];
  onRefresh: () => Promise<void>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

interface PlanFormState {
  name: string;
  price: string;
  currency: string;
  duration_days: string;
  daily_limit: string;
  priority: string;
  max_devices: string;
  support_level: string;
  description: string;
  features: string;
}

const EMPTY_FORM: PlanFormState = {
  name: '',
  price: '25',
  currency: 'USD',
  duration_days: '30',
  daily_limit: '200',
  priority: '35',
  max_devices: '2',
  support_level: 'Priority',
  description: '',
  features: 'Fast OTP queue, Priority workers, Daily usage analytics',
};

export function PackagesView({
  actorId,
  plans,
  onRefresh,
  onNotify,
}: PackagesViewProps) {
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingPlan, setEditingPlan] = useState<PremiumPlan | null>(null);
  const [form, setForm] = useState<PlanFormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  const openCreateModal = () => {
    setEditingPlan(null);
    setForm(EMPTY_FORM);
    setModalMode('create');
  };

  const openEditModal = (plan: PremiumPlan) => {
    setEditingPlan(plan);
    setForm({
      name: plan.name,
      price: String(plan.price),
      currency: plan.currency,
      duration_days: plan.duration_days === null ? '' : String(plan.duration_days),
      daily_limit: String(plan.daily_limit),
      priority: String(plan.priority),
      max_devices: String(plan.max_devices),
      support_level: plan.support_level,
      description: plan.description,
      features: plan.features.join(', '),
    });
    setModalMode('edit');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const featureList = form.features
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const durationVal =
        form.duration_days.trim() === '' ? null : Number(form.duration_days);

      if (modalMode === 'create') {
        const res = await premiumApi.createPlan(actorId, {
          name: form.name.trim(),
          price: Number(form.price),
          currency: form.currency.trim() || 'USD',
          duration_days: durationVal,
          daily_limit: Number(form.daily_limit),
          priority: Number(form.priority),
          max_devices: Number(form.max_devices),
          support_level: form.support_level.trim() || 'Standard',
          description: form.description.trim(),
          features: featureList,
        });
        onNotify('success', `Created package ${res.plan.plan_code}.`);
      } else if (modalMode === 'edit' && editingPlan) {
        const res = await premiumApi.updatePlan(actorId, editingPlan.id, {
          name: form.name.trim(),
          price: Number(form.price),
          currency: form.currency.trim() || 'USD',
          duration_days: durationVal,
          daily_limit: Number(form.daily_limit),
          priority: Number(form.priority),
          max_devices: Number(form.max_devices),
          support_level: form.support_level.trim() || 'Standard',
          description: form.description.trim(),
          features: featureList,
        });
        onNotify('success', `Updated package ${res.plan.plan_code}.`);
      }

      setModalMode(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save package.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (plan: PremiumPlan) => {
    const nextStatus = plan.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await premiumApi.updatePlan(actorId, plan.id, { status: nextStatus });
      onNotify('success', `${plan.plan_code} set to ${nextStatus}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to toggle status.');
    }
  };

  const handleDuplicate = async (plan: PremiumPlan) => {
    try {
      const res = await premiumApi.duplicatePlan(actorId, plan.id);
      onNotify('success', `Duplicated as ${res.plan.plan_code}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to duplicate package.');
    }
  };

  const handleArchiveOrDelete = async (plan: PremiumPlan) => {
    try {
      const res = await premiumApi.deleteOrArchivePlan(actorId, plan.id);
      onNotify(
        'success',
        res.outcome === 'ARCHIVED'
          ? `${plan.plan_code} had existing subscriptions and was archived.`
          : `${plan.plan_code} permanently deleted.`,
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete package.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Subscription Packages
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Configure daily OTP quotas, pricing, durations, and priority tiers. Plans are snapshotted on grant.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 rounded-md bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" />
          Create Package
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3">Plan</th>
                <th className="px-5 py-3 text-right">Price</th>
                <th className="px-5 py-3 text-right">Duration</th>
                <th className="px-5 py-3 text-right">Daily Limit</th>
                <th className="px-5 py-3 text-right">Priority</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {plans.map((plan) => {
                const isFree = plan.plan_code === 'FREE';
                return (
                  <tr key={plan.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular font-semibold text-slate-900">
                          {plan.plan_code}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="font-medium text-slate-700">{plan.name}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {plan.support_level} support · {plan.max_devices} device{plan.max_devices === 1 ? '' : 's'}
                        {plan.features.length > 0 ? ` · ${plan.features.slice(0, 2).join(', ')}` : ''}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono-tabular font-medium text-slate-900">
                      ${plan.price.toFixed(2)} {plan.currency}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono-tabular text-slate-700">
                      {plan.duration_days === null ? 'Lifetime' : `${plan.duration_days}d`}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono-tabular font-medium text-slate-900">
                      {plan.daily_limit}/day
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono-tabular text-slate-600">
                      {plan.priority}
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`text-xs font-semibold ${
                          plan.status === 'ACTIVE'
                            ? 'text-emerald-700'
                            : plan.status === 'INACTIVE'
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {plan.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(plan)}
                          title="Edit Package"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(plan)}
                          disabled={isFree}
                          title="Toggle Active / Inactive"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Power className="h-3.5 w-3.5" />
                          {plan.status === 'ACTIVE' ? 'Pause' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicate(plan)}
                          title="Duplicate Package"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </button>
                        {!isFree && (
                          <button
                            type="button"
                            onClick={() => handleArchiveOrDelete(plan)}
                            title="Delete or Archive"
                            className="inline-flex items-center gap-1 rounded border border-rose-200 px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
                          >
                            <Archive className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {modalMode === 'create'
                  ? 'Create Subscription Package'
                  : `Edit Package · ${editingPlan?.plan_code}`}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 p-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Package Name
                  </label>
                  <input
                    required
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Platinum"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Support Level
                  </label>
                  <input
                    type="text"
                    value={form.support_level}
                    onChange={(e) => setForm({ ...form, support_level: e.target.value })}
                    placeholder="Priority / VIP / Standard"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Price (USD)
                  </label>
                  <input
                    required
                    min="0"
                    step="0.01"
                    type="number"
                    value={form.price}
                    onChange={(e) => setForm({ ...form, price: e.target.value })}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Duration (Days, blank = Lifetime)
                  </label>
                  <input
                    min="1"
                    type="number"
                    value={form.duration_days}
                    onChange={(e) => setForm({ ...form, duration_days: e.target.value })}
                    placeholder="30"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Daily OTP Limit
                  </label>
                  <input
                    required
                    min="1"
                    type="number"
                    value={form.daily_limit}
                    onChange={(e) => setForm({ ...form, daily_limit: e.target.value })}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Queue Priority & Max Devices
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-2">
                    <input
                      required
                      type="number"
                      value={form.priority}
                      onChange={(e) => setForm({ ...form, priority: e.target.value })}
                      aria-label="Priority"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                    />
                    <input
                      required
                      min="1"
                      type="number"
                      value={form.max_devices}
                      onChange={(e) => setForm({ ...form, max_devices: e.target.value })}
                      aria-label="Max Devices"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Features (comma separated)
                </label>
                <input
                  type="text"
                  value={form.features}
                  onChange={(e) => setForm({ ...form, features: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Description
                </label>
                <input
                  type="text"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Optional package summary"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="rounded-md border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {submitting
                    ? 'Saving...'
                    : modalMode === 'create'
                      ? 'Save Package'
                      : 'Update Package'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
