import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  CreditCard,
  Crown,
  Gift,
  LayoutDashboard,
  Lock,
  Menu,
  Package,
  RefreshCw,
  Settings,
  ShieldAlert,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  premiumApi,
  type BotIntegrationResponse,
  type OverviewResponse,
  type SessionInfo,
} from './services/api';
import type {
  AuditLogEntry,
  GiftSubscription,
  PremiumPlan,
  PremiumSubscription,
  PromoCode,
  ReferralRecord,
} from './types/premium';
import { OverviewAnalyticsView } from './components/OverviewAnalyticsView';
import { PackagesView } from './components/PackagesView';
import { MembersSubscriptionsView } from './components/MembersSubscriptionsView';
import { PaymentsView } from './components/PaymentsView';
import { GrowthToolsView } from './components/GrowthToolsView';
import { SettingsLogsBackupView } from './components/SettingsLogsBackupView';
import { MemberPortalView } from './components/MemberPortalView';
import { BotCodeIntegrationView } from './components/BotCodeIntegrationView';

type TabId =
  | 'overview'
  | 'packages'
  | 'members'
  | 'payments'
  | 'growth'
  | 'settings'
  | 'member-portal'
  | 'bot-code';

interface ToastMessage {
  id: number;
  kind: 'success' | 'error';
  text: string;
}

const OWNER_TABS: ReadonlySet<TabId> = new Set([
  'overview',
  'packages',
  'members',
  'payments',
  'growth',
  'settings',
  'bot-code',
]);

export default function App() {
  const [actorId, setActorId] = useState<number>(6864515052);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [session, setSession] = useState<SessionInfo | null>(null);
  const [plans, setPlans] = useState<PremiumPlan[]>([]);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [daysWindow, setDaysWindow] = useState<number>(30);

  const [subscriptions, setSubscriptions] = useState<PremiumSubscription[]>([]);
  const [subStatusFilter, setSubStatusFilter] = useState<string>('ALL');
  const [subSearchQuery, setSubSearchQuery] = useState<string>('');

  const [growthData, setGrowthData] = useState<{
    promos: PromoCode[];
    gifts: GiftSubscription[];
    referrals: ReferralRecord[];
  }>({ promos: [], gifts: [], referrals: [] });

  const [systemData, setSystemData] = useState<{
    settings: Record<string, string>;
    notifications: Array<{
      id: number;
      user_id: number;
      sub_code: string;
      reminder_type: string;
      sent_at: string;
    }>;
    auditLogs: AuditLogEntry[];
  }>({ settings: {}, notifications: [], auditLogs: [] });

  const [botCodeData, setBotCodeData] = useState<BotIntegrationResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const notify = useCallback((kind: 'success' | 'error', text: string) => {
    const id = Date.now();
    setToast({ id, kind, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 4000);
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      const sess = await premiumApi.getSession(actorId);
      setSession(sess);

      const pubPlansRes = await premiumApi.listPublicPlans(actorId, sess.isBotOwner);
      setPlans(pubPlansRes.plans);

      if (sess.isBotOwner) {
        const [ovRes, subRes, grRes, sysRes] = await Promise.all([
          premiumApi.getOverview(actorId, daysWindow),
          premiumApi.listSubscriptions(actorId, subStatusFilter, subSearchQuery),
          premiumApi.getGrowthData(actorId),
          premiumApi.getSystemData(actorId),
        ]);
        setOverview(ovRes);
        setSubscriptions(subRes.subscriptions);
        setGrowthData(grRes);
        setSystemData(sysRes);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load workspace.');
    } finally {
      setLoading(false);
    }
  }, [actorId, daysWindow, subStatusFilter, subSearchQuery, notify]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (activeTab === 'bot-code' && session?.isBotOwner && !botCodeData) {
      premiumApi
        .getBotIntegration(actorId)
        .then((res) => setBotCodeData(res))
        .catch((err) =>
          notify('error', err instanceof Error ? err.message : 'Failed to load Python export.'),
        );
    }
  }, [activeTab, session?.isBotOwner, actorId, botCodeData, notify]);

  const isOwner = Boolean(session?.isBotOwner);
  const isLockedTab = OWNER_TABS.has(activeTab) && session !== null && !isOwner;

  const navGroups: Array<{
    title: string;
    items: Array<{ id: TabId; label: string; icon: typeof LayoutDashboard; badge?: number }>;
  }> = [
    {
      title: 'Owner Console',
      items: [
        { id: 'overview', label: 'Overview & Analytics', icon: LayoutDashboard },
        { id: 'packages', label: 'Packages & Tiers', icon: Package },
        { id: 'members', label: 'Members & Quotas', icon: Users },
        {
          id: 'payments',
          label: 'Payment Management',
          icon: CreditCard,
          badge: isOwner ? overview?.analytics.pending_payments || undefined : undefined,
        },
        { id: 'growth', label: 'Promos, Gifts & Referrals', icon: Gift },
        { id: 'settings', label: 'Settings, Logs & Backup', icon: Settings },
      ],
    },
    {
      title: 'Bot Integration & Testing',
      items: [
        { id: 'member-portal', label: 'Member Simulator', icon: UserCheck },
        { id: 'bot-code', label: 'Python Bot Export', icon: Bot },
      ],
    },
  ];

  const activeNavLabel =
    navGroups.flatMap((g) => g.items).find((i) => i.id === activeTab)?.label || 'Workspace';

  const selectTab = (tab: TabId) => {
    setActiveTab(tab);
    setMobileNavOpen(false);
    if (OWNER_TABS.has(tab) && tab !== 'bot-code') {
      void refreshAll();
    }
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Workspace Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-900 text-white">
              <Crown className="h-4 w-4 text-amber-400" />
            </div>
            <div>
              <div className="font-display text-sm font-bold leading-tight text-slate-900">
                NoonBot Premium
              </div>
              <div className="font-mono-tabular text-[11px] text-slate-500">
                Owner Console v2.0
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
          {navGroups.map((group) => (
            <div key={group.title}>
              <div className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {group.title}
              </div>
              <div className="mt-1.5 space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  const ownerRestricted = OWNER_TABS.has(item.id) && !isOwner;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                      className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-sm font-medium transition-colors ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            active ? 'text-indigo-300' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {ownerRestricted ? (
                        <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      ) : item.badge ? (
                        <span
                          className={`font-mono-tabular text-xs font-semibold ${
                            active ? 'text-amber-300' : 'text-amber-600'
                          }`}
                        >
                          {item.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-200 p-3.5 text-xs">
          <div className="font-medium text-slate-700">SQLite Persistence</div>
          <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
            data/sub_admin_permissions.db
          </div>
          <div className="mt-1 font-mono-tabular text-[11px] text-slate-500">
            Owner ID: {session?.ownerIds.join(', ') || '6864515052'}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
        {/* Top Header */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 sm:gap-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open menu"
              className="shrink-0 rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-slate-400 sm:inline">Premium System</span>
              <span className="hidden text-slate-300 sm:inline">/</span>
              <h1 className="truncate font-display text-sm font-semibold text-slate-900 sm:text-base">
                {activeNavLabel}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="flex items-center gap-2">
              <label
                htmlFor="actor-switcher"
                className="hidden text-xs font-medium text-slate-500 md:inline"
              >
                Acting As:
              </label>
              <select
                id="actor-switcher"
                value={actorId}
                onChange={(e) => setActorId(Number(e.target.value))}
                className={`max-w-[155px] truncate rounded-md border px-2 py-1.5 font-mono-tabular text-xs font-medium focus:border-indigo-600 focus:outline-none sm:max-w-none sm:px-2.5 ${
                  isOwner
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    : 'border-rose-300 bg-rose-50 text-rose-900'
                }`}
              >
                <option value={6864515052}>6864515052 · Bot Owner (Full Access)</option>
                <option value={77001}>77001 · Sub-Admin (Owner Blocked)</option>
                <option value={1004}>1004 · Free Member (Owner Blocked)</option>
              </select>
            </div>

            <button
              type="button"
              onClick={refreshAll}
              title="Refresh Workspace"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Sync</span>
            </button>
          </div>
        </header>

        {/* Inline Toast Banner */}
        {toast && (
          <div className="mx-4 mt-4 sm:mx-6">
            <div
              role="status"
              className={`flex items-center justify-between gap-3 rounded-md border px-4 py-2.5 text-xs font-medium ${
                toast.kind === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              <span className="flex items-center gap-2">
                {toast.kind === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-rose-600" />
                )}
                {toast.text}
              </span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="rounded p-0.5 hover:bg-black/5"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Active View Content */}
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          {isLockedTab ? (
            <div className="mx-auto mt-10 max-w-lg rounded-lg border border-rose-200 bg-white p-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-md bg-rose-50 text-rose-600">
                <Lock className="h-6 w-6" />
              </div>
              <h2 className="mt-4 font-display text-lg font-bold text-slate-900">
                Owner-Only Access Denied
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                Actor <span className="font-mono-tabular font-semibold">{actorId}</span> does not match <code className="font-mono-tabular">ADMIN_IDS</code> (<span className="font-mono-tabular">6864515052</span>). Sub-Admins, Sub-Owners, and standard users are strictly blocked from Premium Management routes.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setActorId(6864515052)}
                  className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
                >
                  Switch to Bot Owner (6864515052)
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('member-portal')}
                  className="rounded-md border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Open Member Simulator
                </button>
              </div>
            </div>
          ) : activeTab === 'overview' ? (
            <OverviewAnalyticsView
              data={overview}
              loading={loading}
              daysWindow={daysWindow}
              onChangeWindow={setDaysWindow}
              onNavigatePayments={() => setActiveTab('payments')}
              onNavigateMembers={() => setActiveTab('members')}
            />
          ) : activeTab === 'packages' ? (
            <PackagesView
              actorId={actorId}
              plans={plans}
              onRefresh={refreshAll}
              onNotify={notify}
            />
          ) : activeTab === 'members' ? (
            <MembersSubscriptionsView
              actorId={actorId}
              subscriptions={subscriptions}
              plans={plans}
              statusFilter={subStatusFilter}
              searchQuery={subSearchQuery}
              onFilterChange={(st, q) => {
                setSubStatusFilter(st);
                setSubSearchQuery(q);
              }}
              onRefresh={refreshAll}
              onNotify={notify}
            />
          ) : activeTab === 'payments' ? (
            <PaymentsView
              actorId={actorId}
              plans={plans}
              onRefresh={refreshAll}
              onNotify={notify}
            />
          ) : activeTab === 'growth' ? (
            <GrowthToolsView
              actorId={actorId}
              promos={growthData.promos}
              gifts={growthData.gifts}
              referrals={growthData.referrals}
              plans={plans}
              onRefresh={refreshAll}
              onNotify={notify}
            />
          ) : activeTab === 'settings' ? (
            <SettingsLogsBackupView
              actorId={actorId}
              settings={systemData.settings}
              notifications={systemData.notifications}
              auditLogs={systemData.auditLogs}
              onRefresh={refreshAll}
              onNotify={notify}
            />
          ) : activeTab === 'member-portal' ? (
            <MemberPortalView
              actorId={actorId}
              members={session?.members || []}
              plans={plans}
              onNotify={notify}
            />
          ) : (
            <BotCodeIntegrationView
              data={botCodeData}
              loading={!botCodeData}
              onNotify={notify}
            />
          )}
        </main>
      </div>
    </div>
  );
}
