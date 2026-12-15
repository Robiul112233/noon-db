import type {
  AnalyticsSummary,
  AuditLogEntry,
  GiftSubscription,
  ManualPaymentMethod,
  MembershipCard,
  PaymentAnalyticsReport,
  PaymentGatewayConfig,
  PaymentMode,
  PaymentNotificationEntry,
  PaymentStatus,
  PlanStatus,
  PremiumPayment,
  PremiumPlan,
  PremiumSubscription,
  PromoCode,
  PromoDiscountType,
  ReferralRecord,
  SubscriptionHistoryEntry,
  SubscriptionStatus,
  UpgradeQuote,
  UsageEntry,
} from '../types/premium';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface SessionInfo {
  actorId: number;
  isBotOwner: boolean;
  ownerIds: number[];
  members: Array<{
    user_id: number;
    name: string;
    username: string;
    role_label: string;
  }>;
}

export interface OverviewResponse {
  analytics: AnalyticsSummary;
  auditLogs: AuditLogEntry[];
  settings: Record<string, string>;
  pendingPayments: PremiumPayment[];
}

export interface MemberPortalResponse {
  card: MembershipCard;
  usageHistory: UsageEntry[];
  subHistory: SubscriptionHistoryEntry[];
  payments: PremiumPayment[];
  notifications: PaymentNotificationEntry[];
  settings: {
    manual_payment_methods: string;
    manual_payment_instructions: string;
    billing_point: string;
    referral_required_count: string;
    referral_reward_days: string;
    trial_enabled: string;
    trial_duration_days: string;
    trial_plan_code: string;
    payment_mode: string;
  };
}

export interface MemberPaymentOptionsResponse {
  paymentModeSetting: string;
  autoEnabled: boolean;
  manualEnabled: boolean;
  defaultPaymentMode: PaymentMode;
  gateways: PaymentGatewayConfig[];
  manualMethods: ManualPaymentMethod[];
  allowedCurrencies: string;
  minAmount: number;
  maxAmount: number;
}

export interface OwnerPaymentDashboardResponse {
  gateways: PaymentGatewayConfig[];
  manualMethods: ManualPaymentMethod[];
  payments: PremiumPayment[];
  paymentAnalytics: PaymentAnalyticsReport;
  notifications: PaymentNotificationEntry[];
  settings: Record<string, string>;
}

export interface BotIntegrationResponse {
  checkpoints: Array<{
    id: string;
    title: string;
    description: string;
    code: string;
  }>;
  files: {
    'bot_integrated.py': string;
    'premium_system.py': string;
    'pg_vault_sync.py': string;
    'requirements.txt': string;
  };
}

export interface PostgresSnapshotSummary {
  id: number;
  snapshot_code: string;
  label: string;
  total_files: number;
  total_bytes: number;
  created_by_actor: number;
  created_at: string;
}

export interface PostgresDbBackupSummary {
  id: number;
  backup_code: string;
  source_db: string;
  sha256: string;
  size_bytes: number;
  created_at: string;
}

export interface PostgresVaultStatusResponse {
  configured: boolean;
  hostLabel: string | null;
  databaseName: string | null;
  snapshots: PostgresSnapshotSummary[];
  dbBackups: PostgresDbBackupSummary[];
  error?: string;
}

export interface PostgresSnapshotFileMeta {
  id: number;
  file_path: string;
  size_bytes: number;
  sha256: string;
  is_binary: boolean;
  updated_at: string;
}

async function requestJson<T>(
  url: string,
  actorId: number,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('x-actor-id', String(actorId));
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { error: text };
    }
  }

  if (!res.ok) {
    throw new ApiError(
      String(parsed.error || `Request failed with status ${res.status}`),
      res.status,
      parsed.code ? String(parsed.code) : undefined,
    );
  }

  return parsed as T;
}

export const premiumApi = {
  getSession(actorId: number) {
    return requestJson<SessionInfo>('/api/premium/session', actorId);
  },

  listPublicPlans(actorId: number, includeInactive = false) {
    return requestJson<{ plans: PremiumPlan[] }>(
      `/api/premium/plans?includeInactive=${includeInactive ? '1' : '0'}`,
      actorId,
    );
  },

  getOverview(actorId: number, days = 30) {
    return requestJson<OverviewResponse>(
      `/api/premium/owner/overview?days=${days}`,
      actorId,
    );
  },

  // Owner Package Management
  listOwnerPlans(actorId: number) {
    return requestJson<{ plans: PremiumPlan[] }>('/api/premium/owner/plans', actorId);
  },

  createPlan(
    actorId: number,
    payload: {
      name: string;
      price: number;
      currency: string;
      duration_days: number | null;
      daily_limit: number;
      priority: number;
      description: string;
      features: string[];
      max_devices: number;
      support_level: string;
    },
  ) {
    return requestJson<{ plan: PremiumPlan }>('/api/premium/owner/plans', actorId, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updatePlan(
    actorId: number,
    planId: number,
    payload: Partial<{
      name: string;
      description: string;
      price: number;
      currency: string;
      duration_days: number | null;
      daily_limit: number;
      priority: number;
      max_devices: number;
      features: string[];
      support_level: string;
      status: PlanStatus;
    }>,
  ) {
    return requestJson<{ plan: PremiumPlan }>(
      `/api/premium/owner/plans/${planId}`,
      actorId,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
  },

  duplicatePlan(actorId: number, planId: number) {
    return requestJson<{ plan: PremiumPlan }>(
      `/api/premium/owner/plans/${planId}/duplicate`,
      actorId,
      { method: 'POST' },
    );
  },

  deleteOrArchivePlan(actorId: number, planId: number) {
    return requestJson<{ outcome: 'DELETED' | 'ARCHIVED' }>(
      `/api/premium/owner/plans/${planId}`,
      actorId,
      { method: 'DELETE' },
    );
  },

  // Owner Subscriptions & Members
  listSubscriptions(actorId: number, status = 'ALL', search = '') {
    const params = new URLSearchParams({ status, search });
    return requestJson<{
      subscriptions: PremiumSubscription[];
      members: SessionInfo['members'];
    }>(`/api/premium/owner/subscriptions?${params.toString()}`, actorId);
  },

  grantSubscription(
    actorId: number,
    payload: { userId: number; planCode: string; durationDays?: number | null },
  ) {
    return requestJson<{ subscription: PremiumSubscription }>(
      '/api/premium/owner/subscriptions/grant',
      actorId,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  extendSubscription(
    actorId: number,
    userId: number,
    days: number,
    fromNow = false,
  ) {
    return requestJson<{ subscription: PremiumSubscription }>(
      `/api/premium/owner/subscriptions/${userId}/extend`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify({ days, fromNow }),
      },
    );
  },

  changeSubscriptionStatus(
    actorId: number,
    userId: number,
    status: SubscriptionStatus,
    note = '',
  ) {
    return requestJson<{ subscription: PremiumSubscription }>(
      `/api/premium/owner/subscriptions/${userId}/status`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify({ status, note }),
      },
    );
  },

  revokeSubscription(actorId: number, userId: number) {
    return requestJson<{ subscription: PremiumSubscription }>(
      `/api/premium/owner/subscriptions/${userId}/revoke`,
      actorId,
      { method: 'POST' },
    );
  },

  resetDailyUsage(actorId: number, userId: number) {
    return requestJson<{ ok: boolean }>(
      `/api/premium/owner/subscriptions/${userId}/reset-usage`,
      actorId,
      { method: 'POST' },
    );
  },

  getSubscriptionHistory(actorId: number, userId: number) {
    return requestJson<{
      subHistory: SubscriptionHistoryEntry[];
      usageHistory: UsageEntry[];
    }>(`/api/premium/owner/subscriptions/${userId}/history`, actorId);
  },

  // Owner Payments (12-Module Dual Payment Management)
  getPaymentDashboard(
    actorId: number,
    status: PaymentStatus | 'ALL' = 'ALL',
    mode: 'ALL' | PaymentMode = 'ALL',
    search = '',
    userId?: number,
  ) {
    const params = new URLSearchParams({ status, mode, search });
    if (userId) params.set('userId', String(userId));
    return requestJson<OwnerPaymentDashboardResponse>(
      `/api/premium/owner/payments/dashboard?${params.toString()}`,
      actorId,
    );
  },

  listPayments(
    actorId: number,
    status: PaymentStatus | 'ALL' = 'ALL',
    mode: 'ALL' | PaymentMode = 'ALL',
    search = '',
    userId?: number,
  ) {
    const params = new URLSearchParams({ status, mode, search });
    if (userId) params.set('userId', String(userId));
    return requestJson<{ payments: PremiumPayment[] }>(
      `/api/premium/owner/payments?${params.toString()}`,
      actorId,
    );
  },

  getUserPaymentHistory(actorId: number, userId: number) {
    return requestJson<{ payments: PremiumPayment[] }>(
      `/api/premium/owner/payments/user/${userId}`,
      actorId,
    );
  },

  approvePayment(actorId: number, paymentCode: string, note = '') {
    return requestJson<{ ok: boolean; message: string; payment?: PremiumPayment }>(
      `/api/premium/owner/payments/${encodeURIComponent(paymentCode)}/approve`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify({ note }),
      },
    );
  },

  rejectOrRefundPayment(
    actorId: number,
    paymentCode: string,
    status: 'REJECTED' | 'REFUNDED',
    note = '',
    revokeOnRefund = true,
  ) {
    return requestJson<{ ok: boolean; message: string; payment?: PremiumPayment }>(
      `/api/premium/owner/payments/${encodeURIComponent(paymentCode)}/reject`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify({ status, note, revokeOnRefund }),
      },
    );
  },

  requestPaymentMoreInfo(actorId: number, paymentCode: string, note: string) {
    return requestJson<{ ok: boolean; message: string }>(
      `/api/premium/owner/payments/${encodeURIComponent(paymentCode)}/request-info`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify({ note }),
      },
    );
  },

  updatePaymentInternalNote(actorId: number, paymentCode: string, internalNote: string) {
    return requestJson<{ payment: PremiumPayment }>(
      `/api/premium/owner/payments/${encodeURIComponent(paymentCode)}/note`,
      actorId,
      {
        method: 'PATCH',
        body: JSON.stringify({ internalNote }),
      },
    );
  },

  updatePaymentGateway(
    actorId: number,
    gatewayCode: string,
    payload: Partial<{
      display_name: string;
      is_enabled: number;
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
      allowed_plan_codes: string[];
      instructions: string;
    }>,
  ) {
    return requestJson<{ gateway: PaymentGatewayConfig }>(
      `/api/premium/owner/gateways/${encodeURIComponent(gatewayCode)}`,
      actorId,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
  },

  createManualMethod(
    actorId: number,
    payload: {
      name: string;
      method_code?: string;
      account_number: string;
      account_type?: string;
      instructions?: string;
      reference_instructions?: string;
      currency?: string;
      min_amount?: number;
      max_amount?: number;
      require_proof?: number;
      allowed_plan_codes?: string[];
      is_enabled?: number;
    },
  ) {
    return requestJson<{ method: ManualPaymentMethod }>(
      '/api/premium/owner/manual-methods',
      actorId,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  updateManualMethod(
    actorId: number,
    id: number,
    payload: Partial<{
      name: string;
      account_number: string;
      account_type: string;
      instructions: string;
      reference_instructions: string;
      currency: string;
      min_amount: number;
      max_amount: number;
      require_proof: number;
      allowed_plan_codes: string[];
      is_enabled: number;
    }>,
  ) {
    return requestJson<{ method: ManualPaymentMethod }>(
      `/api/premium/owner/manual-methods/${id}`,
      actorId,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
  },

  deleteManualMethod(actorId: number, id: number) {
    return requestJson<{ ok: boolean }>(`/api/premium/owner/manual-methods/${id}`, actorId, {
      method: 'DELETE',
    });
  },

  // Owner Growth
  getGrowthData(actorId: number) {
    return requestJson<{
      promos: PromoCode[];
      gifts: GiftSubscription[];
      referrals: ReferralRecord[];
    }>('/api/premium/owner/growth', actorId);
  },

  createPromo(
    actorId: number,
    payload: {
      code: string;
      discountType: PromoDiscountType;
      discountValue: number;
      applicablePlanCode?: string | null;
      maxUses: number;
      perUserLimit: number;
      daysValid?: number | null;
    },
  ) {
    return requestJson<{ promo: PromoCode }>('/api/premium/owner/promos', actorId, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  togglePromo(actorId: number, code: string) {
    return requestJson<{ promo: PromoCode }>(
      `/api/premium/owner/promos/${encodeURIComponent(code)}/toggle`,
      actorId,
      { method: 'POST' },
    );
  },

  grantFreeGift(
    actorId: number,
    payload: { recipientId: number; planCode: string; durationDays: number },
  ) {
    return requestJson<{ gift: GiftSubscription }>('/api/premium/owner/gifts', actorId, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Owner System Settings, Notifications, Audit Logs, Exports, Backups
  getSystemData(actorId: number) {
    return requestJson<{
      settings: Record<string, string>;
      notifications: Array<{
        id: number;
        user_id: number;
        sub_code: string;
        reminder_type: string;
        sent_at: string;
      }>;
      auditLogs: AuditLogEntry[];
    }>('/api/premium/owner/system', actorId);
  },

  updateSettings(actorId: number, updates: Record<string, string>) {
    return requestJson<{ settings: Record<string, string> }>(
      '/api/premium/owner/settings',
      actorId,
      {
        method: 'PUT',
        body: JSON.stringify(updates),
      },
    );
  },

  runExpiryNotificationPass(actorId: number) {
    return requestJson<{
      sent: Array<{ userId: number; subCode: string; reminderType: string }>;
      checkedAt: string;
    }>('/api/premium/owner/notifications/run', actorId, { method: 'POST' });
  },

  async downloadOwnerFile(
    actorId: number,
    endpoint: '/api/premium/owner/export/csv' | '/api/premium/owner/backup',
    fallbackFilename: string,
  ) {
    const res = await fetch(endpoint, {
      headers: { 'x-actor-id': String(actorId) },
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(errData.error || 'Download failed', res.status);
    }
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : fallbackFilename;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  getBotIntegration(actorId: number) {
    return requestJson<BotIntegrationResponse>(
      '/api/premium/owner/bot-integration',
      actorId,
    );
  },

  // PostgreSQL Project Vault & Cloud Backup
  getPgVaultStatus(actorId: number) {
    return requestJson<PostgresVaultStatusResponse>(
      '/api/premium/owner/pg-vault/status',
      actorId,
    );
  },

  listPgVaultSnapshots(actorId: number, connectionString?: string) {
    return requestJson<PostgresVaultStatusResponse>(
      '/api/premium/owner/pg-vault/snapshots',
      actorId,
      {
        method: 'POST',
        body: JSON.stringify(connectionString ? { connectionString } : {}),
      },
    );
  },

  syncPgVault(
    actorId: number,
    payload: { connectionString?: string; label?: string; includeDbBackup?: boolean },
  ) {
    return requestJson<{
      snapshot: PostgresSnapshotSummary;
      dbBackup: PostgresDbBackupSummary | null;
      hostLabel: string;
      databaseName: string;
    }>('/api/premium/owner/pg-vault/sync', actorId, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listPgVaultSnapshotFiles(actorId: number, snapshotId: number, connectionString?: string) {
    return requestJson<{ files: PostgresSnapshotFileMeta[] }>(
      `/api/premium/owner/pg-vault/snapshots/${snapshotId}/files`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify(connectionString ? { connectionString } : {}),
      },
    );
  },

  downloadPgVaultSnapshot(
    actorId: number,
    snapshotId: number,
    payload: { connectionString?: string; filePath?: string },
  ) {
    return requestJson<{
      snapshot: PostgresSnapshotSummary;
      files: Array<{
        file_path: string;
        size_bytes: number;
        sha256: string;
        is_binary: boolean;
        content_text: string | null;
        content_base64: string | null;
      }>;
    }>(`/api/premium/owner/pg-vault/snapshots/${snapshotId}/download`, actorId, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Member Portal Endpoints
  getMemberPortal(actorId: number, userId: number) {
    return requestJson<MemberPortalResponse>(`/api/premium/member/${userId}`, actorId);
  },

  getUpgradeQuote(actorId: number, userId: number, planCode: string) {
    return requestJson<{ quote: UpgradeQuote }>(
      `/api/premium/member/${userId}/quote/${encodeURIComponent(planCode)}`,
      actorId,
    );
  },

  getMemberPaymentOptions(actorId: number, userId: number, planCode?: string) {
    const qs = planCode ? `?planCode=${encodeURIComponent(planCode)}` : '';
    return requestJson<MemberPaymentOptionsResponse>(
      `/api/premium/member/${userId}/payment-options${qs}`,
      actorId,
    );
  },

  submitMemberPayment(
    actorId: number,
    userId: number,
    payload: {
      planCode: string;
      methodName: string;
      txReference: string;
      proofText: string;
      promoCode?: string | null;
      giftRecipientId?: number | null;
    },
  ) {
    return requestJson<{ payment: PremiumPayment }>(
      `/api/premium/member/${userId}/payments`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  initiateAutomaticPayment(
    actorId: number,
    userId: number,
    payload: {
      planCode: string;
      gatewayCode: string;
      promoCode?: string | null;
      giftRecipientId?: number | null;
    },
  ) {
    return requestJson<{ payment: PremiumPayment }>(
      `/api/premium/member/${userId}/payments/automatic`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  verifyAutomaticPayment(
    actorId: number,
    userId: number,
    paymentCode: string,
    payload: { sessionId?: string; valId?: string } = {},
  ) {
    return requestJson<{ ok: boolean; message: string; payment: PremiumPayment }>(
      `/api/premium/member/${userId}/payments/${encodeURIComponent(paymentCode)}/verify`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  requestRefundByUser(actorId: number, userId: number, paymentCode: string, reason: string) {
    return requestJson<{ ok: boolean; message: string }>(
      `/api/premium/member/${userId}/payments/${encodeURIComponent(paymentCode)}/refund-request`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      },
    );
  },

  redeemPromo(actorId: number, userId: number, code: string) {
    return requestJson<{ ok: boolean; message: string }>(
      `/api/premium/member/${userId}/promo`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify({ code }),
      },
    );
  },

  redeemGift(actorId: number, userId: number, giftCode: string) {
    return requestJson<{ ok: boolean; message: string; card?: MembershipCard }>(
      `/api/premium/member/${userId}/gift`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify({ giftCode }),
      },
    );
  },

  startTrial(actorId: number, userId: number) {
    return requestJson<{ ok: boolean; message: string; card?: MembershipCard }>(
      `/api/premium/member/${userId}/trial`,
      actorId,
      { method: 'POST' },
    );
  },

  linkReferral(actorId: number, userId: number, refCode: string) {
    return requestJson<{ ok: boolean; message: string }>(
      `/api/premium/member/${userId}/referral`,
      actorId,
      {
        method: 'POST',
        body: JSON.stringify({ refCode }),
      },
    );
  },

  simulateOtpOperation(actorId: number, userId: number, country = '+971') {
    return requestJson<{
      allowed: boolean;
      reason: string;
      used_today: number;
      daily_limit: number;
      remaining: number;
      plan_code: string;
      timezone: string;
    }>(`/api/premium/member/${userId}/simulate-otp`, actorId, {
      method: 'POST',
      body: JSON.stringify({ country }),
    });
  },
};
