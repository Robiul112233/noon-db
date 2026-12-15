export type PlanStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
export type SubscriptionStatus =
  | 'ACTIVE'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'SUSPENDED'
  | 'PENDING'
  | 'PAUSED';
export type PaymentStatus =
  | 'CREATED'
  | 'PENDING'
  | 'PROCESSING'
  | 'PAID'
  | 'APPROVED'
  | 'FAILED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'REFUNDED'
  | 'EXPIRED';
export type PaymentMode = 'AUTOMATIC' | 'MANUAL';
export type VerificationStatus =
  | 'UNVERIFIED'
  | 'PENDING_REVIEW'
  | 'INFO_REQUESTED'
  | 'VERIFIED'
  | 'FAILED'
  | 'SIGNATURE_INVALID';
export type OwnerReviewStatus =
  | 'N/A'
  | 'PENDING'
  | 'INFO_REQUESTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'REFUNDED';
export type RefundStatus = 'NONE' | 'REQUESTED' | 'REFUNDED';

export type PromoDiscountType = 'PERCENT' | 'FIXED' | 'BONUS_DAYS' | 'FREE_TRIAL';
export type GiftStatus = 'PENDING' | 'REDEEMED' | 'EXPIRED' | 'CANCELLED';
export type ActorRole = 'OWNER' | 'SUB_OWNER' | 'SUB_ADMIN' | 'MEMBER';

export interface ActorIdentity {
  userId: number;
  name: string;
  username: string;
  role: ActorRole;
}

export interface PremiumPlan {
  id: number;
  plan_code: string;
  name: string;
  description: string;
  price: number;
  currency: string;
  duration_days: number | null;
  daily_limit: number;
  total_limit: number | null;
  priority: number;
  max_devices: number;
  features: string[];
  support_level: string;
  trial_eligible: number;
  auto_renew_available: number;
  status: PlanStatus;
  created_at: string;
  updated_at: string;
}

export interface PlanSnapshot {
  plan_code: string;
  name: string;
  price: number;
  currency: string;
  duration_days: number | null;
  daily_limit: number;
  priority: number;
  max_devices: number;
  support_level: string;
  features: string[];
}

export interface PremiumSubscription {
  id: number;
  sub_code: string;
  user_id: number;
  plan_id: number;
  snapshot: PlanSnapshot;
  start_at: string;
  expires_at: string | null;
  status: SubscriptionStatus;
  daily_usage: number;
  last_reset_date: string;
  payment_ref: string | null;
  internal_note: string;
  created_at: string;
  updated_at: string;
  used_today?: number;
  member_name?: string;
  member_username?: string;
}

export interface SubscriptionHistoryEntry {
  id: number;
  sub_code: string;
  user_id: number;
  action: string;
  old_status: string | null;
  new_status: string | null;
  old_plan_code: string | null;
  new_plan_code: string | null;
  old_expires_at: string | null;
  new_expires_at: string | null;
  actor_id: number | null;
  details: string;
  created_at: string;
}

export interface UsageEntry {
  id: number;
  user_id: number;
  sub_code: string | null;
  operation_type: string;
  billing_point: string;
  units: number;
  status: string;
  meta_json: string;
  created_at: string;
}

export interface PremiumPayment {
  id: number;
  payment_code: string;
  user_id: number;
  subscription_id: number | null;
  plan_id: number;
  plan_code?: string;
  plan_name?: string;
  member_name?: string;
  member_username?: string;
  purpose: string;
  payment_mode: PaymentMode;
  method_type: string;
  gateway_code: string | null;
  amount_gross: number;
  discount_amount: number;
  amount_net: number;
  currency: string;
  tx_reference: string | null;
  proof_text: string;
  status: PaymentStatus;
  verification_status: VerificationStatus;
  owner_review_status: OwnerReviewStatus;
  refund_status: RefundStatus;
  checkout_url: string | null;
  external_session_id: string | null;
  expires_at: string | null;
  paid_at: string | null;
  promo_code: string | null;
  gift_code: string | null;
  reviewed_by: number | null;
  reviewed_at: string | null;
  review_note: string;
  internal_note: string;
  created_at: string;
  updated_at: string;
}

export interface PaymentGatewayConfig {
  id: number;
  gateway_code: string;
  provider_type: string;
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
  required_env_vars: string[];
  credentials_configured: boolean;
  missing_env_vars: string[];
  supports_real_api: boolean;
  instructions: string;
  updated_at: string;
}

export interface ManualPaymentMethod {
  id: number;
  method_code: string;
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
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface PaymentNotificationEntry {
  id: number;
  recipient_role: 'USER' | 'OWNER';
  recipient_user_id: number | null;
  event_type: string;
  payment_code: string | null;
  title: string;
  message: string;
  is_read: number;
  created_at: string;
}

export interface PaymentAnalyticsReport {
  automatic_revenue: number;
  manual_revenue: number;
  gross_revenue: number;
  refunded_amount: number;
  net_revenue: number;
  daily_revenue: number;
  monthly_revenue: number;
  total_verified_revenue: number;
  pending_manual_count: number;
  successful_count: number;
  failed_count: number;
  refunded_count: number;
  gateway_breakdown: Array<{
    gateway_code: string;
    payment_mode: PaymentMode;
    transactions: number;
    gross_revenue: number;
    refunded_amount: number;
    net_revenue: number;
  }>;
  package_breakdown: Array<{
    plan_code: string;
    transactions: number;
    net_revenue: number;
  }>;
}

export interface PromoCode {
  id: number;
  code: string;
  discount_type: PromoDiscountType;
  discount_value: number;
  applicable_plan_code: string | null;
  max_uses: number;
  per_user_limit: number;
  used_count: number;
  expires_at: string | null;
  is_active: number;
  created_at: string;
}

export interface GiftSubscription {
  id: number;
  gift_code: string;
  giver_id: number;
  recipient_id: number;
  plan_id: number;
  plan_code?: string;
  duration_days: number;
  is_free_grant: number;
  status: GiftStatus;
  expires_at: string;
  redeemed_at: string | null;
  created_at: string;
}

export interface ReferralRecord {
  id: number;
  user_id: number;
  ref_code: string;
  referred_by: number | null;
  qualified_count: number;
  reward_days_earned: number;
  created_at: string;
}

export interface AuditLogEntry {
  id: number;
  actor_id: number;
  action_type: string;
  target_user_id: number | null;
  related_ref: string | null;
  old_value: string | null;
  new_value: string | null;
  result: string;
  created_at: string;
}

export interface AnalyticsSummary {
  total_registered_users: number;
  active_subscriptions: number;
  expired_subscriptions: number;
  pending_payments: number;
  successful_payments: number;
  failed_payments: number;
  gross_revenue: number;
  net_revenue: number;
  daily_net_revenue: number;
  most_popular_package: string;
  trial_conversion_rate: number;
  plan_breakdown: Array<{ plan_code: string; active_count: number; revenue: number }>;
}

export interface UpgradeQuote {
  current_plan_code: string;
  target_plan_code: string;
  target_plan: PremiumPlan;
  remaining_days: number;
  proration_credit: number;
  gross_price: number;
  net_price: number;
  currency: string;
}

export interface MembershipCard {
  user_id: number;
  plan_code: string;
  plan_name: string;
  status: string;
  start_at: string | null;
  expires_at: string | null;
  remaining_days: number | null;
  daily_limit: number;
  used_today: number;
  remaining_today: number;
  usage_percent: number;
  timezone: string;
  referral_code: string;
  qualified_referrals: number;
  reward_days_earned: number;
  trial_used: boolean;
}
