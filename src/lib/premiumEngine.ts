import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AnalyticsSummary,
  AuditLogEntry,
  GiftSubscription,
  ManualPaymentMethod,
  MembershipCard,
  OwnerReviewStatus,
  PaymentAnalyticsReport,
  PaymentGatewayConfig,
  PaymentMode,
  PaymentNotificationEntry,
  PaymentStatus,
  PlanSnapshot,
  PlanStatus,
  PremiumPayment,
  PremiumPlan,
  PremiumSubscription,
  PromoCode,
  PromoDiscountType,
  ReferralRecord,
  RefundStatus,
  SubscriptionHistoryEntry,
  SubscriptionStatus,
  UpgradeQuote,
  UsageEntry,
  VerificationStatus,
} from '../types/premium.ts';
import {
  GATEWAY_SPECS,
  initiateGatewayCheckoutSession,
  inspectGatewayCredentials,
  validateSafeGatewayUrl,
  verifyGatewayTransactionServerSide,
} from './paymentGateways.ts';

export const DEFAULT_OWNER_IDS = [6864515052];

export function isoUtc(date?: Date | null): string {
  return (date ?? new Date()).toISOString();
}

export function parseIsoUtc(value?: string | null): Date | null {
  if (!value) return null;
  const dt = new Date(value);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function getDayKeyInTimezone(tzName = 'Asia/Dhaka', now = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: tzName || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function calculateProrationCredit(
  oldPrice: number,
  oldDurationDays: number | null,
  expiresAtIso: string | null,
  now = new Date(),
  prorationEnabled = true,
): { remainingDays: number; credit: number } {
  if (!prorationEnabled || !oldDurationDays || oldDurationDays <= 0 || !expiresAtIso) {
    return { remainingDays: 0, credit: 0 };
  }
  const exp = parseIsoUtc(expiresAtIso);
  if (!exp || exp.getTime() <= now.getTime()) {
    return { remainingDays: 0, credit: 0 };
  }
  const remMs = exp.getTime() - now.getTime();
  const remainingDays = Math.max(0, Math.floor(remMs / 86_400_000));
  const ratio = Math.min(1, remMs / (oldDurationDays * 86_400_000));
  return {
    remainingDays,
    credit: Number((oldPrice * ratio).toFixed(2)),
  };
}

export function evaluatePromoBenefit(
  grossPrice: number,
  discountType: PromoDiscountType,
  discountValue: number,
): { discountAmount: number; bonusDays: number } {
  if (discountType === 'PERCENT') {
    const pct = Math.max(0, Math.min(100, discountValue));
    return {
      discountAmount: Number(((grossPrice * pct) / 100).toFixed(2)),
      bonusDays: 0,
    };
  }
  if (discountType === 'FIXED') {
    return {
      discountAmount: Number(Math.min(grossPrice, Math.max(0, discountValue)).toFixed(2)),
      bonusDays: 0,
    };
  }
  if (discountType === 'BONUS_DAYS') {
    return {
      discountAmount: 0,
      bonusDays: Math.max(0, Math.floor(discountValue)),
    };
  }
  return { discountAmount: 0, bonusDays: 0 };
}

export class OwnerOnlyError extends Error {
  statusCode = 403;
  constructor(message = 'Access denied. Only the Bot Owner can perform this action.') {
    super(message);
    this.name = 'OwnerOnlyError';
  }
}

export class ValidationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export interface MemberDirectoryEntry {
  user_id: number;
  name: string;
  username: string;
  role_label: string;
}

export class PremiumEngine {
  public readonly dbPath: string;
  public readonly ownerIds: Set<number>;
  public readonly backupDir: string;
  private db: DatabaseSync;

  constructor(
    dbPath: string,
    ownerIds: number[] = DEFAULT_OWNER_IDS,
    backupDir = path.join(path.dirname(dbPath === ':memory:' ? '.' : dbPath), 'backups'),
  ) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.backupDir = backupDir;

    const envOwners = (process.env.BOT_OWNER_IDS || '').trim();
    if (envOwners) {
      const parsed = envOwners
        .split(',')
        .map((x) => Number(x.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      this.ownerIds = new Set(parsed.length > 0 ? parsed : ownerIds);
    } else {
      this.ownerIds = new Set(ownerIds);
    }

    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initDatabase();
    this.seedDefaults();
  }

  public close(): void {
    this.db.close();
  }

  public isBotOwner(userId: number | null | undefined): boolean {
    if (userId === null || userId === undefined || !Number.isFinite(Number(userId))) {
      return false;
    }
    return this.ownerIds.has(Number(userId));
  }

  private assertOwner(actorId: number | null | undefined): number {
    if (!this.isBotOwner(actorId)) {
      throw new OwnerOnlyError('🚫 Access denied. Only the Bot Owner can access Premium Management.');
    }
    return Number(actorId);
  }

  public initDatabase(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bot_members (
        user_id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        username TEXT NOT NULL DEFAULT 'None',
        role_label TEXT NOT NULL DEFAULT 'MEMBER',
        joined_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS premium_plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plan_code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        price REAL NOT NULL DEFAULT 0.0,
        currency TEXT NOT NULL DEFAULT 'USD',
        duration_days INTEGER,
        daily_limit INTEGER NOT NULL DEFAULT 2,
        total_limit INTEGER,
        priority INTEGER NOT NULL DEFAULT 10,
        max_devices INTEGER NOT NULL DEFAULT 1,
        features_json TEXT NOT NULL DEFAULT '[]',
        support_level TEXT NOT NULL DEFAULT 'Standard',
        trial_eligible INTEGER NOT NULL DEFAULT 0,
        auto_renew_available INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS premium_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sub_code TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        plan_id INTEGER NOT NULL REFERENCES premium_plans(id),
        plan_snapshot_json TEXT NOT NULL,
        start_at TEXT NOT NULL,
        expires_at TEXT,
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'CANCELLED', 'SUSPENDED', 'PENDING', 'PAUSED')),
        daily_usage INTEGER NOT NULL DEFAULT 0,
        last_reset_date TEXT NOT NULL,
        payment_ref TEXT,
        internal_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscription_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sub_code TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        action TEXT NOT NULL,
        old_status TEXT,
        new_status TEXT,
        old_plan_code TEXT,
        new_plan_code TEXT,
        old_expires_at TEXT,
        new_expires_at TEXT,
        actor_id INTEGER,
        details TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscription_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        sub_code TEXT,
        operation_type TEXT NOT NULL,
        billing_point TEXT NOT NULL,
        units INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'CHARGED',
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS usage_daily_counters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        day_key TEXT NOT NULL,
        used_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, day_key)
      );

      CREATE TABLE IF NOT EXISTS premium_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        payment_code TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        subscription_id INTEGER,
        plan_id INTEGER NOT NULL REFERENCES premium_plans(id),
        purpose TEXT NOT NULL DEFAULT 'SUBSCRIBE',
        payment_mode TEXT NOT NULL DEFAULT 'MANUAL' CHECK (payment_mode IN ('AUTOMATIC', 'MANUAL')),
        method_type TEXT NOT NULL DEFAULT 'MANUAL',
        gateway_code TEXT,
        amount_gross REAL NOT NULL,
        discount_amount REAL NOT NULL DEFAULT 0.0,
        amount_net REAL NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        tx_reference TEXT,
        proof_text TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('CREATED', 'PENDING', 'PROCESSING', 'PAID', 'APPROVED', 'FAILED', 'CANCELLED', 'REJECTED', 'REFUNDED', 'EXPIRED')),
        verification_status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
        owner_review_status TEXT NOT NULL DEFAULT 'PENDING',
        refund_status TEXT NOT NULL DEFAULT 'NONE',
        checkout_url TEXT,
        external_session_id TEXT,
        expires_at TEXT,
        paid_at TEXT,
        promo_code TEXT,
        gift_code TEXT,
        reviewed_by INTEGER,
        reviewed_at TEXT,
        review_note TEXT NOT NULL DEFAULT '',
        internal_note TEXT NOT NULL DEFAULT '',
        idempotency_key TEXT UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payment_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        payment_code TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        external_tx_id TEXT UNIQUE,
        amount REAL NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        raw_meta_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payment_gateways (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        gateway_code TEXT NOT NULL UNIQUE,
        provider_type TEXT NOT NULL DEFAULT 'CUSTOM',
        display_name TEXT NOT NULL,
        is_enabled INTEGER NOT NULL DEFAULT 0,
        mode TEXT NOT NULL DEFAULT 'TEST' CHECK (mode IN ('TEST', 'LIVE')),
        api_base_url TEXT NOT NULL DEFAULT '',
        webhook_url TEXT NOT NULL DEFAULT '',
        success_url TEXT NOT NULL DEFAULT '',
        cancel_url TEXT NOT NULL DEFAULT '',
        currency TEXT NOT NULL DEFAULT 'USD',
        min_amount REAL NOT NULL DEFAULT 1.0,
        max_amount REAL NOT NULL DEFAULT 5000.0,
        merchant_id TEXT NOT NULL DEFAULT '',
        store_id TEXT NOT NULL DEFAULT '',
        allowed_plan_codes_json TEXT NOT NULL DEFAULT '[]',
        instructions TEXT NOT NULL DEFAULT '',
        config_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS manual_payment_methods (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        method_code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        account_number TEXT NOT NULL DEFAULT '',
        account_type TEXT NOT NULL DEFAULT 'Personal',
        instructions TEXT NOT NULL DEFAULT '',
        reference_instructions TEXT NOT NULL DEFAULT 'Enter exact Transaction ID / Reference Number',
        currency TEXT NOT NULL DEFAULT 'USD',
        min_amount REAL NOT NULL DEFAULT 1.0,
        max_amount REAL NOT NULL DEFAULT 5000.0,
        require_proof INTEGER NOT NULL DEFAULT 1,
        allowed_plan_codes_json TEXT NOT NULL DEFAULT '[]',
        is_enabled INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 10,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payment_notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recipient_role TEXT NOT NULL CHECK (recipient_role IN ('USER', 'OWNER')),
        recipient_user_id INTEGER,
        event_type TEXT NOT NULL,
        payment_code TEXT,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS promo_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        discount_type TEXT NOT NULL CHECK (discount_type IN ('PERCENT', 'FIXED', 'BONUS_DAYS', 'FREE_TRIAL')),
        discount_value REAL NOT NULL DEFAULT 0.0,
        applicable_plan_code TEXT,
        max_uses INTEGER NOT NULL DEFAULT 100,
        per_user_limit INTEGER NOT NULL DEFAULT 1,
        used_count INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS promo_redemptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        promo_code TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        payment_code TEXT,
        benefit_summary TEXT NOT NULL DEFAULT '',
        redeemed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS referral_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL UNIQUE,
        ref_code TEXT NOT NULL UNIQUE,
        referred_by INTEGER,
        qualified_count INTEGER NOT NULL DEFAULT 0,
        reward_days_earned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS referral_rewards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        referrer_id INTEGER NOT NULL,
        referred_user_id INTEGER NOT NULL UNIQUE,
        reward_days INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'ISSUED',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS gift_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        gift_code TEXT NOT NULL UNIQUE,
        giver_id INTEGER NOT NULL,
        recipient_id INTEGER NOT NULL,
        plan_id INTEGER NOT NULL REFERENCES premium_plans(id),
        duration_days INTEGER NOT NULL DEFAULT 30,
        is_free_grant INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'REDEEMED', 'EXPIRED', 'CANCELLED')),
        expires_at TEXT NOT NULL,
        redeemed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscription_trials (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL UNIQUE,
        plan_code TEXT NOT NULL,
        duration_days INTEGER NOT NULL,
        daily_limit INTEGER NOT NULL,
        starts_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscription_notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sub_code TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        stage TEXT NOT NULL,
        message_preview TEXT NOT NULL DEFAULT '',
        sent_at TEXT NOT NULL,
        UNIQUE(sub_code, stage)
      );

      CREATE TABLE IF NOT EXISTS subscription_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscription_audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_id INTEGER NOT NULL,
        action_type TEXT NOT NULL,
        target_user_id INTEGER,
        related_ref TEXT,
        old_value TEXT,
        new_value TEXT,
        result TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sub_user_status ON premium_subscriptions(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_pay_user_status ON premium_payments(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_usage_user_day ON subscription_usage(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_audit_actor ON subscription_audit_logs(actor_id, created_at);
    `);

    const row = this.db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number };
    if (row.v < 1) {
      this.db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)').run(isoUtc());
    }
    if (row.v < 2) {
      this.migrateToDualPaymentSchemaV2();
      this.db.prepare('INSERT OR REPLACE INTO schema_migrations (version, applied_at) VALUES (2, ?)').run(isoUtc());
    }

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_pay_mode_status ON premium_payments(payment_mode, status);
      CREATE INDEX IF NOT EXISTS idx_pay_notif_role ON payment_notifications(recipient_role, created_at);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_tx_ref
        ON premium_payments(gateway_code, tx_reference)
        WHERE tx_reference IS NOT NULL AND tx_reference != '' AND status IN ('PENDING', 'PROCESSING', 'PAID', 'APPROVED');
    `);
  }

  private migrateToDualPaymentSchemaV2(): void {
    // Upgrade payment_gateways columns if an earlier v1 DB exists
    const gwCols = (this.db.prepare('PRAGMA table_info(payment_gateways)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    const gwAdditions: Array<[string, string]> = [
      ['provider_type', "TEXT NOT NULL DEFAULT 'CUSTOM'"],
      ['mode', "TEXT NOT NULL DEFAULT 'TEST'"],
      ['api_base_url', "TEXT NOT NULL DEFAULT ''"],
      ['webhook_url', "TEXT NOT NULL DEFAULT ''"],
      ['success_url', "TEXT NOT NULL DEFAULT ''"],
      ['cancel_url', "TEXT NOT NULL DEFAULT ''"],
      ['currency', "TEXT NOT NULL DEFAULT 'USD'"],
      ['min_amount', 'REAL NOT NULL DEFAULT 1.0'],
      ['max_amount', 'REAL NOT NULL DEFAULT 5000.0'],
      ['merchant_id', "TEXT NOT NULL DEFAULT ''"],
      ['store_id', "TEXT NOT NULL DEFAULT ''"],
      ['allowed_plan_codes_json', "TEXT NOT NULL DEFAULT '[]'"],
    ];
    for (const [colName, colDef] of gwAdditions) {
      if (!gwCols.includes(colName)) {
        this.db.exec(`ALTER TABLE payment_gateways ADD COLUMN ${colName} ${colDef};`);
      }
    }

    // Check if premium_payments needs unified v2 column & CHECK constraint upgrade
    const payCols = (this.db.prepare('PRAGMA table_info(premium_payments)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    if (!payCols.includes('payment_mode')) {
      this.db.exec('PRAGMA foreign_keys = OFF;');
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          CREATE TABLE premium_payments_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            payment_code TEXT NOT NULL UNIQUE,
            user_id INTEGER NOT NULL,
            subscription_id INTEGER,
            plan_id INTEGER NOT NULL REFERENCES premium_plans(id),
            purpose TEXT NOT NULL DEFAULT 'SUBSCRIBE',
            payment_mode TEXT NOT NULL DEFAULT 'MANUAL' CHECK (payment_mode IN ('AUTOMATIC', 'MANUAL')),
            method_type TEXT NOT NULL DEFAULT 'MANUAL',
            gateway_code TEXT,
            amount_gross REAL NOT NULL,
            discount_amount REAL NOT NULL DEFAULT 0.0,
            amount_net REAL NOT NULL,
            currency TEXT NOT NULL DEFAULT 'USD',
            tx_reference TEXT,
            proof_text TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('CREATED', 'PENDING', 'PROCESSING', 'PAID', 'APPROVED', 'FAILED', 'CANCELLED', 'REJECTED', 'REFUNDED', 'EXPIRED')),
            verification_status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
            owner_review_status TEXT NOT NULL DEFAULT 'PENDING',
            refund_status TEXT NOT NULL DEFAULT 'NONE',
            checkout_url TEXT,
            external_session_id TEXT,
            expires_at TEXT,
            paid_at TEXT,
            promo_code TEXT,
            gift_code TEXT,
            reviewed_by INTEGER,
            reviewed_at TEXT,
            review_note TEXT NOT NULL DEFAULT '',
            internal_note TEXT NOT NULL DEFAULT '',
            idempotency_key TEXT UNIQUE,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          INSERT INTO premium_payments_v2 (
            id, payment_code, user_id, plan_id, purpose, payment_mode, method_type, gateway_code,
            amount_gross, discount_amount, amount_net, currency, tx_reference, proof_text, status,
            verification_status, owner_review_status, refund_status, paid_at, promo_code, gift_code,
            reviewed_by, reviewed_at, review_note, created_at, updated_at
          )
          SELECT
            id, payment_code, user_id, plan_id, purpose,
            CASE WHEN method_type = 'AUTOMATIC' THEN 'AUTOMATIC' ELSE 'MANUAL' END,
            method_type, gateway_code,
            amount_gross, discount_amount, amount_net, currency, tx_reference, proof_text,
            CASE WHEN status = 'APPROVED' THEN 'PAID' WHEN status = 'TIMEOUT' THEN 'EXPIRED' ELSE status END,
            CASE WHEN status = 'APPROVED' THEN 'VERIFIED' WHEN status IN ('REJECTED', 'FAILED') THEN 'FAILED' ELSE 'PENDING_REVIEW' END,
            CASE WHEN status = 'APPROVED' THEN 'APPROVED' WHEN status = 'REJECTED' THEN 'REJECTED' WHEN status = 'REFUNDED' THEN 'REFUNDED' ELSE 'PENDING' END,
            CASE WHEN status = 'REFUNDED' THEN 'REFUNDED' ELSE 'NONE' END,
            CASE WHEN status = 'APPROVED' THEN COALESCE(reviewed_at, updated_at) ELSE NULL END,
            promo_code, gift_code, reviewed_by, reviewed_at, review_note, created_at, updated_at
          FROM premium_payments;
          DROP TABLE premium_payments;
          ALTER TABLE premium_payments_v2 RENAME TO premium_payments;
          CREATE INDEX IF NOT EXISTS idx_pay_user_status ON premium_payments(user_id, status);
        `);
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      } finally {
        this.db.exec('PRAGMA foreign_keys = ON;');
      }
    }
  }

  public seedDefaults(): void {
    const now = isoUtc();
    const defaultSettings: Record<string, string> = {
      timezone: 'Asia/Dhaka',
      billing_point: 'on_otp_verified',
      default_currency: 'USD',
      allow_downgrade: '1',
      proration_enabled: '1',
      referral_required_count: '5',
      referral_reward_days: '3',
      referral_max_reward_days: '90',
      trial_enabled: '1',
      trial_plan_code: 'BRONZE',
      trial_duration_days: '3',
      trial_daily_limit: '15',
      gift_default_days: '30',
      gift_expiry_days: '14',
      notify_stages: '3d,1d,1h,0d',
      manual_payment_methods: 'bKash,Nagad,Rocket,Bank Transfer',
      manual_payment_instructions:
        'Send exact package amount to Owner wallet/account and submit Transaction ID + proof.',
      payment_mode: 'BOTH',
      auto_payments_enabled: '1',
      manual_payments_enabled: '1',
      default_payment_mode: 'MANUAL',
      allowed_currencies: 'USD,BDT,EUR',
      payment_session_expiry_minutes: '30',
      payment_min_amount: '1',
      payment_max_amount: '5000',
      manual_require_proof: '1',
      manual_require_confirmation: '1',
      payment_confirmation_message:
        'Your payment has been verified and your Premium membership is now active!',
      payment_failed_message:
        'Payment verification failed or expired. Please retry or select another payment method.',
      refund_policy_text:
        'Refund requests are reviewed by the Bot Owner within 48 hours of verified payment.',
      notify_user_payment_events: '1',
      notify_owner_payment_events: '1',
    };

    const insertSetting = this.db.prepare(
      'INSERT OR IGNORE INTO subscription_settings (key, value, updated_at) VALUES (?, ?, ?)',
    );
    for (const [k, v] of Object.entries(defaultSettings)) {
      insertSetting.run(k, v, now);
    }

    const defaultPlans: Array<[string, string, string, number, string, number | null, number, number, number, string[], string, number, number]> = [
      ['FREE', 'FREE', 'Starter free tier with baseline daily quota', 0, 'USD', null, 2, 10, 1, ['2 OTP ops/day', 'Standard queue'], 'Standard', 0, 0],
      ['BRONZE', 'BRONZE', '7-day Bronze plan for regular operators', 5, 'USD', 7, 20, 20, 2, ['20 OTP ops/day', '7 days validity', '2 sessions'], 'Standard', 1, 1],
      ['GOLD', 'GOLD', '30-day Gold plan for scaling teams', 12, 'USD', 30, 100, 30, 3, ['100 OTP ops/day', '30 days validity', 'Priority routing'], 'Priority', 1, 1],
      ['DIAMOND', 'DIAMOND', '90-day Diamond plan for high-volume desks', 25, 'USD', 90, 300, 40, 5, ['300 OTP ops/day', '90 days validity', 'VIP support'], 'VIP', 0, 1],
    ];

    const insertPlan = this.db.prepare(`
      INSERT OR IGNORE INTO premium_plans (
        plan_code, name, description, price, currency, duration_days,
        daily_limit, total_limit, priority, max_devices, features_json,
        support_level, trial_eligible, auto_renew_available, status,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
    `);
    for (const p of defaultPlans) {
      insertPlan.run(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], JSON.stringify(p[9]), p[10], p[11], p[12], now, now);
    }

    const appBase = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const defaultGateways: Array<[string, string, string, string, string]> = [
      ['STRIPE', 'STRIPE', 'Stripe Checkout (Card / Apple Pay)', 'USD', GATEWAY_SPECS.STRIPE.setupDocs],
      ['SSLCOMMERZ', 'SSLCOMMERZ', 'SSLCommerz (BD Cards / MFS)', 'BDT', GATEWAY_SPECS.SSLCOMMERZ.setupDocs],
      ['PAYPAL', 'PAYPAL', 'PayPal Orders v2 Checkout', 'USD', GATEWAY_SPECS.PAYPAL.setupDocs],
      ['BKASH_API', 'BKASH_API', 'bKash Tokenized Merchant API', 'BDT', GATEWAY_SPECS.BKASH_API.setupDocs],
      ['NAGAD_API', 'NAGAD_API', 'Nagad Merchant API', 'BDT', GATEWAY_SPECS.NAGAD_API.setupDocs],
    ];

    const insertGateway = this.db.prepare(`
      INSERT OR IGNORE INTO payment_gateways (
        gateway_code, provider_type, display_name, is_enabled, mode,
        api_base_url, webhook_url, success_url, cancel_url,
        currency, min_amount, max_amount, allowed_plan_codes_json,
        instructions, config_json, updated_at
      ) VALUES (?, ?, ?, ?, 'TEST', ?, ?, ?, ?, ?, 1.0, 5000.0, '[]', ?, '{}', ?)
    `);
    for (const [code, providerType, name, currency, docs] of defaultGateways) {
      const creds = inspectGatewayCredentials(code);
      const spec = GATEWAY_SPECS[code];
      insertGateway.run(
        code,
        providerType,
        name,
        creds.configured ? 1 : 0,
        spec?.defaultTestBaseUrl || '',
        `${appBase}/api/payments/webhook/${code}`,
        `${appBase}/payment/success`,
        `${appBase}/payment/cancel`,
        currency,
        docs,
        now,
      );
    }

    const defaultManualMethods: Array<[string, string, string, string, string, string, string, number, number, number, number]> = [
      [
        'BKASH_PERSONAL',
        'bKash Personal / Send Money',
        '01700-000000',
        'Personal',
        'Open bKash -> Send Money -> Enter number -> Use your Telegram ID as reference.',
        'Submit exact 10-character bKash TrxID (e.g. 9K7A2B1C3D).',
        'USD',
        1,
        5000,
        1,
        10,
      ],
      [
        'NAGAD_PERSONAL',
        'Nagad Personal',
        '01800-000000',
        'Personal',
        'Open Nagad -> Send Money -> Send exact USD/BDT equivalent.',
        'Enter Nagad Transaction ID and sender last 4 digits.',
        'USD',
        1,
        5000,
        1,
        20,
      ],
      [
        'ROCKET_AGENT',
        'Rocket Cash Out / Send',
        '01900-000000-1',
        'Merchant',
        'Send exact amount to Rocket account and keep receipt SMS.',
        'Submit Rocket Txn ID and sender number.',
        'USD',
        1,
        5000,
        1,
        30,
      ],
      [
        'BANK_TRANSFER',
        'Bank / USDT TRC20 Transfer',
        'TRC20: TDemoOwnerWalletAddress99',
        'Crypto / Bank',
        'Send exact USDT (TRC20) or Wire Transfer amount (network fees on sender).',
        'Submit blockchain TxHash or Bank wire reference.',
        'USD',
        1,
        5000,
        1,
        40,
      ],
    ];

    const insertManual = this.db.prepare(`
      INSERT OR IGNORE INTO manual_payment_methods (
        method_code, name, account_number, account_type, instructions,
        reference_instructions, currency, min_amount, max_amount,
        require_proof, allowed_plan_codes_json, is_enabled, sort_order,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 1, ?, ?, ?)
    `);
    for (const m of defaultManualMethods) {
      insertManual.run(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], now, now);
    }
  }

  public seedDemoWorkspace(): void {
    const existingMembers = this.db.prepare('SELECT COUNT(*) AS c FROM bot_members').get() as { c: number };
    if (existingMembers.c > 0) return;

    const now = new Date();
    const nowIso = isoUtc(now);
    const insertMember = this.db.prepare(
      'INSERT OR IGNORE INTO bot_members (user_id, name, username, role_label, joined_at) VALUES (?, ?, ?, ?, ?)',
    );
    insertMember.run(6864515052, 'Rabiul Owner', 'rabiul_owner', 'OWNER', nowIso);
    insertMember.run(77001, 'Tariq Sub-Admin', 'tariq_mod', 'SUB_ADMIN', nowIso);
    insertMember.run(1001, 'Nadia Rahman', 'nadia_ops', 'MEMBER', isoUtc(new Date(now.getTime() - 18 * 86_400_000)));
    insertMember.run(1002, 'Faisal Al-Harbi', 'faisal_sa', 'MEMBER', isoUtc(new Date(now.getTime() - 12 * 86_400_000)));
    insertMember.run(1003, 'Amina Karim', 'amina_uae', 'MEMBER', isoUtc(new Date(now.getTime() - 6 * 86_400_000)));
    insertMember.run(1004, 'Zayd Siddiqui', 'zayd_free', 'MEMBER', isoUtc(new Date(now.getTime() - 2 * 86_400_000)));

    const ownerId = Array.from(this.ownerIds)[0] ?? 6864515052;
    this.grantOrSetSubscription(1001, 'DIAMOND', 62, 'PAY-SEED001', ownerId, 'SEED_GRANT');
    this.grantOrSetSubscription(1002, 'GOLD', 2, 'PAY-SEED002', ownerId, 'SEED_GRANT'); // Expiring in 2 days
    this.grantOrSetSubscription(1003, 'BRONZE', 5, 'PAY-SEED003', ownerId, 'SEED_GRANT');

    // Simulate some usage today
    this.consumeQuotaAtomic(1001, 'otp_operation', 14, { country: '+971' });
    this.consumeQuotaAtomic(1002, 'otp_operation', 18, { country: '+966' });
    this.consumeQuotaAtomic(1004, 'otp_operation', 1, { country: '+971' });

    // Seed automatic paid, manual paid & pending manual payments for realistic analytics
    const gold = this.getPlan(undefined, 'GOLD')!;
    const diamond = this.getPlan(undefined, 'DIAMOND')!;
    const bronze = this.getPlan(undefined, 'BRONZE')!;
    this.db
      .prepare(
        `INSERT OR IGNORE INTO premium_payments (
          payment_code, user_id, plan_id, purpose, payment_mode, method_type, gateway_code,
          amount_gross, discount_amount, amount_net, currency, tx_reference, proof_text,
          status, verification_status, owner_review_status, refund_status, paid_at,
          promo_code, gift_code, reviewed_by, reviewed_at, review_note, internal_note, idempotency_key,
          created_at, updated_at
        ) VALUES (?, ?, ?, 'SUBSCRIBE', 'AUTOMATIC', 'AUTOMATIC', ?, ?, ?, ?, ?, ?, ?, 'PAID', 'VERIFIED', 'N/A', 'NONE', ?, NULL, NULL, NULL, ?, ?, '', ?, ?, ?)`,
      )
      .run('PAY-SEED001', 1001, diamond.id, 'STRIPE', 25, 0, 25, 'USD', 'ch_stripe_seed_001', 'Stripe Checkout Session verified', nowIso, nowIso, 'Verified via Stripe API', 'IDEM-SEED001', nowIso, nowIso);

    this.db
      .prepare(
        `INSERT OR IGNORE INTO premium_payments (
          payment_code, user_id, plan_id, purpose, payment_mode, method_type, gateway_code,
          amount_gross, discount_amount, amount_net, currency, tx_reference, proof_text,
          status, verification_status, owner_review_status, refund_status, paid_at,
          promo_code, gift_code, reviewed_by, reviewed_at, review_note, internal_note, idempotency_key,
          created_at, updated_at
        ) VALUES (?, ?, ?, 'SUBSCRIBE', 'MANUAL', 'MANUAL', ?, ?, ?, ?, ?, ?, ?, 'PAID', 'VERIFIED', 'APPROVED', 'NONE', ?, NULL, NULL, ?, ?, ?, '', ?, ?, ?)`,
      )
      .run('PAY-SEED002', 1002, gold.id, 'BKASH_PERSONAL', 12, 0, 12, 'USD', 'BK-8841209', 'Sent from 017xxxx912', nowIso, ownerId, nowIso, 'Matched SMS receipt', 'IDEM-SEED002', nowIso, nowIso);

    this.db
      .prepare(
        `INSERT OR IGNORE INTO premium_payments (
          payment_code, user_id, plan_id, purpose, payment_mode, method_type, gateway_code,
          amount_gross, discount_amount, amount_net, currency, tx_reference, proof_text,
          status, verification_status, owner_review_status, refund_status, paid_at,
          promo_code, gift_code, reviewed_by, reviewed_at, review_note, internal_note, idempotency_key,
          created_at, updated_at
        ) VALUES (?, ?, ?, 'SUBSCRIBE', 'MANUAL', 'MANUAL', ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'PENDING_REVIEW', 'PENDING', 'NONE', NULL, NULL, NULL, NULL, NULL, '', '', ?, ?, ?)`,
      )
      .run('PAY-WAIT103', 1003, gold.id, 'NAGAD_PERSONAL', 12, 0, 12, 'USD', 'NG-5530198', 'Upgrade from Bronze · Trx NG-5530198', 'IDEM-WAIT103', nowIso, nowIso);

    this.emitPaymentNotification(
      'OWNER',
      null,
      'NEW_MANUAL_PAYMENT',
      'PAY-WAIT103',
      'Pending Manual Payment PAY-WAIT103',
      'User 1003 submitted $12.00 USD via NAGAD_PERSONAL (TX: NG-5530198).',
    );

    // Seed promo code, gift, referral
    this.createPromoCode(ownerId, 'GOLD20', 'PERCENT', 20, 'GOLD', 100, 1, 30);
    this.createPromoCode(ownerId, 'WELCOME3', 'BONUS_DAYS', 3, null, 200, 1, 30);
    this.grantFreeGift(ownerId, 1004, 'BRONZE', 7);
    this.getOrCreateReferralCode(1001);
    const ref2 = this.getOrCreateReferralCode(1002);
    this.registerReferralLink(1003, ref2);
    this.recordQualifyingReferralEvent(1003);
    void bronze;
  }

  // ------------------ Settings ------------------
  public getSetting(key: string, defaultVal = ''): string {
    const row = this.db.prepare('SELECT value FROM subscription_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : defaultVal;
  }

  public getAllSettings(): Record<string, string> {
    const rows = this.db.prepare('SELECT key, value FROM subscription_settings ORDER BY key ASC').all() as Array<{
      key: string;
      value: string;
    }>;
    const out: Record<string, string> = {};
    for (const r of rows) out[r.key] = r.value;
    return out;
  }

  public setSetting(key: string, value: string, actorId: number): void {
    this.assertOwner(actorId);
    if (!key.trim()) throw new ValidationError('Setting key cannot be empty.');
    const now = isoUtc();
    const oldRow = this.db.prepare('SELECT value FROM subscription_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    this.db
      .prepare(
        `INSERT INTO subscription_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key.trim(), String(value), now);
    this.logAudit(actorId, 'UPDATE_SETTING', null, key.trim(), oldRow?.value ?? null, String(value), 'SUCCESS');
  }

  public logAudit(
    actorId: number,
    actionType: string,
    targetUserId: number | null,
    relatedRef: string | null,
    oldValue: unknown,
    newValue: unknown,
    result: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO subscription_audit_logs (
          actor_id, action_type, target_user_id, related_ref, old_value, new_value, result, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        actorId,
        actionType,
        targetUserId,
        relatedRef,
        oldValue !== null && oldValue !== undefined ? (typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue)) : null,
        newValue !== null && newValue !== undefined ? (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)) : null,
        result,
        isoUtc(),
      );
  }

  public listAuditLogs(limit = 50): AuditLogEntry[] {
    return this.db
      .prepare('SELECT * FROM subscription_audit_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as AuditLogEntry[];
  }

  // ------------------ Packages ------------------
  private mapPlanRow(row: Record<string, unknown>): PremiumPlan {
    let features: string[] = [];
    try {
      features = JSON.parse(String(row.features_json || '[]'));
    } catch {
      features = [];
    }
    return {
      id: Number(row.id),
      plan_code: String(row.plan_code),
      name: String(row.name),
      description: String(row.description || ''),
      price: Number(row.price),
      currency: String(row.currency || 'USD'),
      duration_days: row.duration_days === null || row.duration_days === undefined ? null : Number(row.duration_days),
      daily_limit: Number(row.daily_limit),
      total_limit: row.total_limit === null || row.total_limit === undefined ? null : Number(row.total_limit),
      priority: Number(row.priority),
      max_devices: Number(row.max_devices),
      features,
      support_level: String(row.support_level || 'Standard'),
      trial_eligible: Number(row.trial_eligible),
      auto_renew_available: Number(row.auto_renew_available),
      status: String(row.status) as PlanStatus,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  public listPlans(includeInactive = false): PremiumPlan[] {
    const sql = includeInactive
      ? 'SELECT * FROM premium_plans ORDER BY priority ASC, id ASC'
      : "SELECT * FROM premium_plans WHERE status = 'ACTIVE' ORDER BY priority ASC, id ASC";
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPlanRow(r));
  }

  public getPlan(planId?: number, planCode?: string): PremiumPlan | null {
    let row: Record<string, unknown> | undefined;
    if (planId !== undefined) {
      row = this.db.prepare('SELECT * FROM premium_plans WHERE id = ?').get(Number(planId)) as
        | Record<string, unknown>
        | undefined;
    } else if (planCode) {
      row = this.db.prepare('SELECT * FROM premium_plans WHERE plan_code = ?').get(planCode.trim().toUpperCase()) as
        | Record<string, unknown>
        | undefined;
    }
    return row ? this.mapPlanRow(row) : null;
  }

  public createPlan(
    actorId: number,
    input: {
      name: string;
      price: number;
      currency?: string;
      duration_days?: number | null;
      daily_limit: number;
      priority?: number;
      description?: string;
      features?: string[];
      max_devices?: number;
      support_level?: string;
      trial_eligible?: number;
    },
  ): PremiumPlan {
    this.assertOwner(actorId);
    const cleanName = (input.name || '').trim();
    if (!cleanName) throw new ValidationError('Package name is required.');
    if (!Number.isFinite(input.price) || input.price < 0) throw new ValidationError('Price must be 0 or greater.');
    if (!Number.isInteger(input.daily_limit) || input.daily_limit < 0) {
      throw new ValidationError('Daily limit must be a non-negative integer.');
    }
    if (input.duration_days !== null && input.duration_days !== undefined && (!Number.isInteger(input.duration_days) || input.duration_days <= 0)) {
      throw new ValidationError('Duration days must be a positive integer or unlimited.');
    }

    const base =
      cleanName
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'PLAN';
    const exists = this.getPlan(undefined, base);
    const planCode = exists ? `${base}_${crypto.randomBytes(2).toString('hex').toUpperCase()}` : base;
    const now = isoUtc();

    const res = this.db
      .prepare(
        `INSERT INTO premium_plans (
          plan_code, name, description, price, currency, duration_days,
          daily_limit, total_limit, priority, max_devices, features_json,
          support_level, trial_eligible, auto_renew_available, status,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, 'ACTIVE', ?, ?)`,
      )
      .run(
        planCode,
        cleanName,
        (input.description || '').trim(),
        Number(input.price),
        (input.currency || 'USD').trim().toUpperCase(),
        input.duration_days ?? null,
        input.daily_limit,
        input.priority ?? 25,
        input.max_devices ?? 1,
        JSON.stringify(input.features ?? []),
        input.support_level || 'Standard',
        input.trial_eligible ?? 1,
        now,
        now,
      );

    const created = this.getPlan(Number(res.lastInsertRowid))!;
    this.logAudit(actorId, 'CREATE_PLAN', null, planCode, null, created, 'SUCCESS');
    return created;
  }

  public updatePlan(
    actorId: number,
    planId: number,
    updates: Partial<{
      name: string;
      description: string;
      price: number;
      currency: string;
      duration_days: number | null;
      daily_limit: number;
      priority: number;
      max_devices: number;
      support_level: string;
      status: PlanStatus;
      features: string[];
    }>,
  ): PremiumPlan {
    this.assertOwner(actorId);
    const existing = this.getPlan(planId);
    if (!existing) throw new ValidationError('Package not found.');

    const nextName = updates.name !== undefined ? updates.name.trim() : existing.name;
    if (!nextName) throw new ValidationError('Package name cannot be empty.');
    const nextPrice = updates.price !== undefined ? Number(updates.price) : existing.price;
    if (!Number.isFinite(nextPrice) || nextPrice < 0) throw new ValidationError('Price cannot be negative.');
    const nextDailyLimit = updates.daily_limit !== undefined ? Number(updates.daily_limit) : existing.daily_limit;
    if (!Number.isInteger(nextDailyLimit) || nextDailyLimit < 0) throw new ValidationError('Daily limit must be >= 0.');

    const nextStatus = updates.status ?? existing.status;
    if (!['ACTIVE', 'INACTIVE', 'ARCHIVED'].includes(nextStatus)) {
      throw new ValidationError('Invalid package status.');
    }

    const now = isoUtc();
    this.db
      .prepare(
        `UPDATE premium_plans SET
          name = ?, description = ?, price = ?, currency = ?, duration_days = ?,
          daily_limit = ?, priority = ?, max_devices = ?, support_level = ?,
          status = ?, features_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextName,
        updates.description !== undefined ? updates.description.trim() : existing.description,
        nextPrice,
        updates.currency !== undefined ? updates.currency.trim().toUpperCase() : existing.currency,
        updates.duration_days !== undefined ? updates.duration_days : existing.duration_days,
        nextDailyLimit,
        updates.priority !== undefined ? Number(updates.priority) : existing.priority,
        updates.max_devices !== undefined ? Number(updates.max_devices) : existing.max_devices,
        updates.support_level !== undefined ? updates.support_level : existing.support_level,
        nextStatus,
        JSON.stringify(updates.features !== undefined ? updates.features : existing.features),
        now,
        planId,
      );

    const updated = this.getPlan(planId)!;
    this.logAudit(actorId, 'UPDATE_PLAN', null, existing.plan_code, existing, updated, 'SUCCESS');
    return updated;
  }

  public duplicatePlan(actorId: number, planId: number): PremiumPlan {
    this.assertOwner(actorId);
    const src = this.getPlan(planId);
    if (!src) throw new ValidationError('Package not found.');
    return this.createPlan(actorId, {
      name: `${src.name} Copy`,
      price: src.price,
      currency: src.currency,
      duration_days: src.duration_days,
      daily_limit: src.daily_limit,
      priority: src.priority,
      description: src.description,
      features: src.features,
      max_devices: src.max_devices,
      support_level: src.support_level,
      trial_eligible: src.trial_eligible,
    });
  }

  public deleteOrArchivePlan(actorId: number, planId: number): 'ARCHIVED' | 'DELETED' {
    this.assertOwner(actorId);
    const plan = this.getPlan(planId);
    if (!plan) throw new ValidationError('Package not found.');
    if (plan.plan_code === 'FREE') throw new ValidationError('Default FREE plan cannot be deleted.');

    const refSub = this.db.prepare('SELECT 1 FROM premium_subscriptions WHERE plan_id = ? LIMIT 1').get(planId);
    const refPay = this.db.prepare('SELECT 1 FROM premium_payments WHERE plan_id = ? LIMIT 1').get(planId);
    const now = isoUtc();

    if (refSub || refPay) {
      this.db.prepare("UPDATE premium_plans SET status = 'ARCHIVED', updated_at = ? WHERE id = ?").run(now, planId);
      this.logAudit(actorId, 'ARCHIVE_PLAN', null, plan.plan_code, plan.status, 'ARCHIVED', 'SUCCESS');
      return 'ARCHIVED';
    }

    this.db.prepare('DELETE FROM premium_plans WHERE id = ?').run(planId);
    this.logAudit(actorId, 'DELETE_PLAN', null, plan.plan_code, plan, null, 'SUCCESS');
    return 'DELETED';
  }

  // ------------------ Subscriptions & Expiry ------------------
  private expireDueSubscriptions(now = new Date()): void {
    const nowIso = isoUtc(now);
    const due = this.db
      .prepare(
        "SELECT sub_code, user_id, expires_at FROM premium_subscriptions WHERE status = 'ACTIVE' AND expires_at IS NOT NULL AND expires_at <= ?",
      )
      .all(nowIso) as Array<{ sub_code: string; user_id: number; expires_at: string }>;

    for (const row of due) {
      this.db.prepare("UPDATE premium_subscriptions SET status = 'EXPIRED', updated_at = ? WHERE sub_code = ?").run(nowIso, row.sub_code);
      this.db
        .prepare(
          `INSERT INTO subscription_history (
            sub_code, user_id, action, old_status, new_status, old_expires_at, new_expires_at, actor_id, details, created_at
          ) VALUES (?, ?, 'EXPIRE', 'ACTIVE', 'EXPIRED', ?, ?, NULL, 'Automatic expiry', ?)`,
        )
        .run(row.sub_code, row.user_id, row.expires_at, row.expires_at, nowIso);
    }
  }

  private mapSubRow(row: Record<string, unknown>): PremiumSubscription {
    let snapshot: PlanSnapshot;
    try {
      snapshot = JSON.parse(String(row.plan_snapshot_json || '{}'));
    } catch {
      snapshot = {
        plan_code: 'FREE',
        name: 'FREE',
        price: 0,
        currency: 'USD',
        duration_days: null,
        daily_limit: 2,
        priority: 10,
        max_devices: 1,
        support_level: 'Standard',
        features: [],
      };
    }
    return {
      id: Number(row.id),
      sub_code: String(row.sub_code),
      user_id: Number(row.user_id),
      plan_id: Number(row.plan_id),
      snapshot,
      start_at: String(row.start_at),
      expires_at: row.expires_at ? String(row.expires_at) : null,
      status: String(row.status) as SubscriptionStatus,
      daily_usage: Number(row.daily_usage),
      last_reset_date: String(row.last_reset_date),
      payment_ref: row.payment_ref ? String(row.payment_ref) : null,
      internal_note: String(row.internal_note || ''),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
      used_today: row.used_today !== undefined ? Number(row.used_today) : undefined,
      member_name: row.member_name !== undefined ? String(row.member_name) : undefined,
      member_username: row.member_username !== undefined ? String(row.member_username) : undefined,
    };
  }

  public getActiveSubscription(userId: number): PremiumSubscription | null {
    this.expireDueSubscriptions();
    const row = this.db
      .prepare("SELECT * FROM premium_subscriptions WHERE user_id = ? AND status = 'ACTIVE' ORDER BY id DESC LIMIT 1")
      .get(Number(userId)) as Record<string, unknown> | undefined;
    return row ? this.mapSubRow(row) : null;
  }

  public getLatestSubscription(userId: number): PremiumSubscription | null {
    this.expireDueSubscriptions();
    const row = this.db
      .prepare('SELECT * FROM premium_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1')
      .get(Number(userId)) as Record<string, unknown> | undefined;
    return row ? this.mapSubRow(row) : null;
  }

  public listSubscriptions(statusFilter?: string, search = ''): PremiumSubscription[] {
    this.expireDueSubscriptions();
    const tzName = this.getSetting('timezone', 'Asia/Dhaka');
    const dk = getDayKeyInTimezone(tzName);

    const rows = this.db
      .prepare(
        `SELECT s.*,
          COALESCE(m.name, 'User ' || s.user_id) AS member_name,
          COALESCE(m.username, 'None') AS member_username,
          COALESCE(u.used_count, 0) AS used_today
         FROM premium_subscriptions s
         LEFT JOIN bot_members m ON m.user_id = s.user_id
         LEFT JOIN usage_daily_counters u ON u.user_id = s.user_id AND u.day_key = ?
         WHERE s.id IN (SELECT MAX(id) FROM premium_subscriptions GROUP BY user_id)
         ORDER BY s.updated_at DESC, s.id DESC`,
      )
      .all(dk) as Array<Record<string, unknown>>;

    let subs = rows.map((r) => this.mapSubRow(r));
    if (statusFilter && statusFilter !== 'ALL') {
      subs = subs.filter((s) => s.status === statusFilter);
    }
    const q = search.trim().toLowerCase();
    if (q) {
      subs = subs.filter(
        (s) =>
          String(s.user_id).includes(q) ||
          s.sub_code.toLowerCase().includes(q) ||
          (s.member_name || '').toLowerCase().includes(q) ||
          (s.member_username || '').toLowerCase().includes(q) ||
          s.snapshot.plan_code.toLowerCase().includes(q),
      );
    }
    return subs;
  }

  public listMembers(): MemberDirectoryEntry[] {
    return this.db
      .prepare('SELECT user_id, name, username, role_label FROM bot_members ORDER BY user_id ASC')
      .all() as unknown as MemberDirectoryEntry[];
  }

  public ensureMemberRecord(userId: number, name?: string, username?: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO bot_members (user_id, name, username, role_label, joined_at) VALUES (?, ?, ?, ?, ?)')
      .run(Number(userId), name || `User ${userId}`, username || 'None', 'MEMBER', isoUtc());
  }

  public grantOrSetSubscription(
    userId: number,
    planCode: string,
    durationDaysOverride?: number | null,
    paymentRef?: string | null,
    actorId?: number | null,
    actionLabel = 'GRANT',
  ): PremiumSubscription {
    if (actorId !== undefined && actorId !== null && actionLabel !== 'FREE_TRIAL' && actionLabel !== 'PROMO_BONUS') {
      this.assertOwner(actorId);
    }
    const plan = this.getPlan(undefined, planCode);
    if (!plan) throw new ValidationError(`Unknown plan: ${planCode}`);
    this.ensureMemberRecord(userId);

    const tzName = this.getSetting('timezone', 'Asia/Dhaka');
    const dayKey = getDayKeyInTimezone(tzName);
    const nowDt = new Date();
    const nowIso = isoUtc(nowDt);
    const durDays = durationDaysOverride !== undefined ? durationDaysOverride : plan.duration_days;
    const expiresIso = durDays !== null ? isoUtc(new Date(nowDt.getTime() + durDays * 86_400_000)) : null;

    const snapshot: PlanSnapshot = {
      plan_code: plan.plan_code,
      name: plan.name,
      price: plan.price,
      currency: plan.currency,
      duration_days: durDays,
      daily_limit: plan.daily_limit,
      priority: plan.priority,
      max_devices: plan.max_devices,
      support_level: plan.support_level,
      features: plan.features,
    };

    const subCode = `SUB-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const prevActive = this.db
        .prepare("SELECT sub_code, expires_at FROM premium_subscriptions WHERE user_id = ? AND status = 'ACTIVE'")
        .all(Number(userId)) as Array<{ sub_code: string; expires_at: string | null }>;

      for (const old of prevActive) {
        this.db
          .prepare("UPDATE premium_subscriptions SET status = 'CANCELLED', updated_at = ? WHERE sub_code = ?")
          .run(nowIso, old.sub_code);
        this.db
          .prepare(
            `INSERT INTO subscription_history (
              sub_code, user_id, action, old_status, new_status, old_plan_code, new_plan_code,
              old_expires_at, new_expires_at, actor_id, details, created_at
            ) VALUES (?, ?, 'SUPERSEDED', 'ACTIVE', 'CANCELLED', ?, ?, ?, ?, ?, 'Replaced by new plan', ?)`,
          )
          .run(old.sub_code, Number(userId), old.sub_code, plan.plan_code, old.expires_at, expiresIso, actorId ?? null, nowIso);
      }

      this.db
        .prepare(
          `INSERT INTO premium_subscriptions (
            sub_code, user_id, plan_id, plan_snapshot_json, start_at, expires_at,
            status, daily_usage, last_reset_date, payment_ref, internal_note, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', 0, ?, ?, '', ?, ?)`,
        )
        .run(
          subCode,
          Number(userId),
          plan.id,
          JSON.stringify(snapshot),
          nowIso,
          expiresIso,
          dayKey,
          paymentRef ?? null,
          nowIso,
          nowIso,
        );

      this.db
        .prepare(
          `INSERT INTO subscription_history (
            sub_code, user_id, action, old_status, new_status, old_plan_code, new_plan_code,
            old_expires_at, new_expires_at, actor_id, details, created_at
          ) VALUES (?, ?, ?, NULL, 'ACTIVE', NULL, ?, NULL, ?, ?, ?, ?)`,
        )
        .run(subCode, Number(userId), actionLabel, plan.plan_code, expiresIso, actorId ?? null, `Ref=${paymentRef || 'N/A'}`, nowIso);

      if (actorId !== undefined && actorId !== null) {
        this.logAudit(actorId, actionLabel, Number(userId), subCode, null, { plan_code: plan.plan_code, expires_at: expiresIso }, 'SUCCESS');
      }

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.getActiveSubscription(userId)!;
  }

  public extendSubscription(userId: number, extraDays: number, actorId?: number | null, fromNow = false): PremiumSubscription {
    if (actorId !== undefined && actorId !== null) {
      this.assertOwner(actorId);
    }
    if (!Number.isInteger(extraDays) || extraDays <= 0) {
      throw new ValidationError('Extension days must be a positive integer.');
    }

    this.expireDueSubscriptions();
    const row = this.db
      .prepare('SELECT * FROM premium_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1')
      .get(Number(userId)) as Record<string, unknown> | undefined;
    if (!row) throw new ValidationError('User has no subscription record to extend.');

    const sub = this.mapSubRow(row);
    const nowDt = new Date();
    const nowIso = isoUtc(nowDt);
    const oldExp = parseIsoUtc(sub.expires_at);
    const baseDt = !fromNow && sub.status === 'ACTIVE' && oldExp && oldExp.getTime() > nowDt.getTime() ? oldExp : nowDt;
    const newExpIso = isoUtc(new Date(baseDt.getTime() + extraDays * 86_400_000));

    this.db
      .prepare("UPDATE premium_subscriptions SET status = 'ACTIVE', expires_at = ?, updated_at = ? WHERE sub_code = ?")
      .run(newExpIso, nowIso, sub.sub_code);

    this.db
      .prepare(
        `INSERT INTO subscription_history (
          sub_code, user_id, action, old_status, new_status, old_plan_code, new_plan_code,
          old_expires_at, new_expires_at, actor_id, details, created_at
        ) VALUES (?, ?, 'EXTEND', ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sub.sub_code,
        Number(userId),
        sub.status,
        sub.snapshot.plan_code,
        sub.snapshot.plan_code,
        sub.expires_at,
        newExpIso,
        actorId ?? null,
        `+${extraDays} days`,
        nowIso,
      );

    if (actorId !== undefined && actorId !== null) {
      this.logAudit(
        actorId,
        'EXTEND_SUBSCRIPTION',
        Number(userId),
        sub.sub_code,
        { expires_at: sub.expires_at, status: sub.status },
        { expires_at: newExpIso, status: 'ACTIVE' },
        'SUCCESS',
      );
    }

    return this.getActiveSubscription(userId)!;
  }

  public changeSubscriptionStatus(
    userId: number,
    newStatus: SubscriptionStatus,
    actorId: number,
    note = '',
  ): PremiumSubscription | null {
    this.assertOwner(actorId);
    if (!['ACTIVE', 'EXPIRED', 'CANCELLED', 'SUSPENDED', 'PAUSED'].includes(newStatus)) {
      throw new ValidationError(`Invalid status: ${newStatus}`);
    }

    const row = this.db
      .prepare('SELECT * FROM premium_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1')
      .get(Number(userId)) as Record<string, unknown> | undefined;
    if (!row) return null;

    const sub = this.mapSubRow(row);
    const nowIso = isoUtc();
    this.db
      .prepare(
        "UPDATE premium_subscriptions SET status = ?, internal_note = CASE WHEN ? != '' THEN ? ELSE internal_note END, updated_at = ? WHERE sub_code = ?",
      )
      .run(newStatus, note, note, nowIso, sub.sub_code);

    this.db
      .prepare(
        `INSERT INTO subscription_history (
          sub_code, user_id, action, old_status, new_status, old_expires_at, new_expires_at, actor_id, details, created_at
        ) VALUES (?, ?, 'STATUS_CHANGE', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(sub.sub_code, Number(userId), sub.status, newStatus, sub.expires_at, sub.expires_at, actorId, note, nowIso);

    this.logAudit(actorId, `STATUS_${newStatus}`, Number(userId), sub.sub_code, sub.status, newStatus, 'SUCCESS');
    return this.getLatestSubscription(userId);
  }

  public revokeToFree(userId: number, actorId: number, reason = 'Revoked by Owner'): PremiumSubscription {
    this.assertOwner(actorId);
    const sub = this.grantOrSetSubscription(userId, 'FREE', null, 'REVOKE', actorId, 'REVOKE_TO_FREE');
    this.logAudit(actorId, 'REVOKE_PREMIUM', Number(userId), sub.sub_code, 'PAID', 'FREE', reason);
    return sub;
  }

  // ------------------ Upgrade & Proration ------------------
  public calculateUpgradeQuote(userId: number, targetPlanCode: string): UpgradeQuote {
    const targetPlan = this.getPlan(undefined, targetPlanCode);
    if (!targetPlan) throw new ValidationError('Target plan not found.');
    const active = this.getActiveSubscription(userId);
    const prorationOn = this.getSetting('proration_enabled', '1') === '1';

    let credit = 0;
    let remainingDays = 0;
    let currentPlanCode = 'FREE';

    if (active) {
      currentPlanCode = active.snapshot.plan_code;
      const calc = calculateProrationCredit(
        Number(active.snapshot.price || 0),
        active.snapshot.duration_days,
        active.expires_at,
        new Date(),
        prorationOn,
      );
      remainingDays = calc.remainingDays;
      credit = calc.credit;
    }

    const gross = Number(targetPlan.price.toFixed(2));
    const net = Number(Math.max(0, gross - credit).toFixed(2));
    return {
      current_plan_code: currentPlanCode,
      target_plan_code: targetPlan.plan_code,
      target_plan: targetPlan,
      remaining_days: remainingDays,
      proration_credit: credit,
      gross_price: gross,
      net_price: net,
      currency: targetPlan.currency,
    };
  }

  // ------------------ Daily Usage & Atomic Quota ------------------
  public getEffectiveDailyLimit(userId: number): { dailyLimit: number; planName: string; planCode: string; status: string } {
    const active = this.getActiveSubscription(userId);
    if (active) {
      return {
        dailyLimit: active.snapshot.daily_limit,
        planName: active.snapshot.name,
        planCode: active.snapshot.plan_code,
        status: 'ACTIVE',
      };
    }

    const latest = this.getLatestSubscription(userId);
    if (latest && ['SUSPENDED', 'PAUSED'].includes(latest.status)) {
      return {
        dailyLimit: 0,
        planName: latest.snapshot.name,
        planCode: latest.snapshot.plan_code,
        status: latest.status,
      };
    }

    const freePlan = this.getPlan(undefined, 'FREE');
    if (freePlan && freePlan.status === 'ACTIVE') {
      return {
        dailyLimit: freePlan.daily_limit,
        planName: freePlan.name,
        planCode: freePlan.plan_code,
        status: 'FREE_DEFAULT',
      };
    }
    return {
      dailyLimit: 0,
      planName: 'NONE',
      planCode: 'NONE',
      status: latest?.status ?? 'NONE',
    };
  }

  public getUsedToday(userId: number, dayKey?: string): number {
    const tzName = this.getSetting('timezone', 'Asia/Dhaka');
    const dk = dayKey || getDayKeyInTimezone(tzName);
    const row = this.db
      .prepare('SELECT used_count FROM usage_daily_counters WHERE user_id = ? AND day_key = ?')
      .get(Number(userId), dk) as { used_count: number } | undefined;
    return row ? Number(row.used_count) : 0;
  }

  public resetDailyUsage(userId: number, actorId: number): void {
    this.assertOwner(actorId);
    const tzName = this.getSetting('timezone', 'Asia/Dhaka');
    const dk = getDayKeyInTimezone(tzName);
    const nowIso = isoUtc();

    this.db
      .prepare(
        `INSERT INTO usage_daily_counters (user_id, day_key, used_count, updated_at)
         VALUES (?, ?, 0, ?)
         ON CONFLICT(user_id, day_key) DO UPDATE SET used_count = 0, updated_at = excluded.updated_at`,
      )
      .run(Number(userId), dk, nowIso);
    this.db
      .prepare("UPDATE premium_subscriptions SET daily_usage = 0, last_reset_date = ?, updated_at = ? WHERE user_id = ? AND status = 'ACTIVE'")
      .run(dk, nowIso, Number(userId));
    this.logAudit(actorId, 'RESET_DAILY_USAGE', Number(userId), dk, null, '0', 'SUCCESS');
  }

  public consumeQuotaAtomic(
    userId: number,
    operationType = 'otp_operation',
    units = 1,
    meta: Record<string, unknown> = {},
  ): { allowed: boolean; message: string; usedToday: number; dailyLimit: number; remaining: number; planName: string } {
    if (this.isBotOwner(userId)) {
      return {
        allowed: true,
        message: 'Owner bypass',
        usedToday: this.getUsedToday(userId),
        dailyLimit: 999999,
        remaining: 999999,
        planName: 'OWNER',
      };
    }

    const tzName = this.getSetting('timezone', 'Asia/Dhaka');
    const billingPoint = this.getSetting('billing_point', 'on_otp_verified');
    const dayKey = getDayKeyInTimezone(tzName);
    const nowIso = isoUtc();

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.expireDueSubscriptions();
      const activeRow = this.db
        .prepare("SELECT * FROM premium_subscriptions WHERE user_id = ? AND status = 'ACTIVE' ORDER BY id DESC LIMIT 1")
        .get(Number(userId)) as Record<string, unknown> | undefined;

      let dailyLimit = 0;
      let planName = 'FREE';
      let subCode: string | null = null;
      let subLastReset = dayKey;

      if (activeRow) {
        const sub = this.mapSubRow(activeRow);
        dailyLimit = sub.snapshot.daily_limit;
        planName = sub.snapshot.name;
        subCode = sub.sub_code;
        subLastReset = sub.last_reset_date;
      } else {
        const latest = this.db
          .prepare('SELECT status FROM premium_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1')
          .get(Number(userId)) as { status: string } | undefined;

        if (latest && ['SUSPENDED', 'PAUSED', 'CANCELLED'].includes(latest.status)) {
          this.db.exec('COMMIT;');
          return {
            allowed: false,
            message: `Your subscription is currently ${latest.status}. Please renew or contact Owner.`,
            usedToday: this.getUsedToday(userId, dayKey),
            dailyLimit: 0,
            remaining: 0,
            planName: latest.status,
          };
        }

        const freePlan = this.getPlan(undefined, 'FREE');
        if (!freePlan || freePlan.status !== 'ACTIVE') {
          this.db.exec('COMMIT;');
          return {
            allowed: false,
            message: 'No active subscription or free tier available.',
            usedToday: this.getUsedToday(userId, dayKey),
            dailyLimit: 0,
            remaining: 0,
            planName: 'INACTIVE',
          };
        }
        dailyLimit = freePlan.daily_limit;
        planName = freePlan.name;
      }

      const counterRow = this.db
        .prepare('SELECT used_count FROM usage_daily_counters WHERE user_id = ? AND day_key = ?')
        .get(Number(userId), dayKey) as { used_count: number } | undefined;
      const usedToday = counterRow ? Number(counterRow.used_count) : 0;

      if (usedToday + units > dailyLimit) {
        this.db.exec('COMMIT;');
        const remaining = Math.max(0, dailyLimit - usedToday);
        return {
          allowed: false,
          message: `DAILY LIMIT REACHED — Plan: ${planName} · Limit: ${dailyLimit}/day · Used: ${usedToday} · Remaining: ${remaining}`,
          usedToday,
          dailyLimit,
          remaining,
          planName,
        };
      }

      const newUsed = usedToday + units;
      this.db
        .prepare(
          `INSERT INTO usage_daily_counters (user_id, day_key, used_count, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, day_key) DO UPDATE SET used_count = excluded.used_count, updated_at = excluded.updated_at`,
        )
        .run(Number(userId), dayKey, newUsed, nowIso);

      if (subCode) {
        const subDaily = subLastReset === dayKey ? newUsed : units;
        this.db
          .prepare('UPDATE premium_subscriptions SET daily_usage = ?, last_reset_date = ?, updated_at = ? WHERE sub_code = ?')
          .run(subDaily, dayKey, nowIso, subCode);
      }

      this.db
        .prepare(
          `INSERT INTO subscription_usage (
            user_id, sub_code, operation_type, billing_point, units, status, meta_json, created_at
          ) VALUES (?, ?, ?, ?, ?, 'CHARGED', ?, ?)`,
        )
        .run(Number(userId), subCode, operationType, billingPoint, units, JSON.stringify(meta), nowIso);

      this.db.exec('COMMIT;');
      return {
        allowed: true,
        message: 'Quota charged successfully.',
        usedToday: newUsed,
        dailyLimit,
        remaining: Math.max(0, dailyLimit - newUsed),
        planName,
      };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  // ------------------ Payment Gateways & Manual Methods ------------------
  private mapGatewayRow(row: Record<string, unknown>): PaymentGatewayConfig {
    const code = String(row.gateway_code);
    const creds = inspectGatewayCredentials(code);
    const spec = GATEWAY_SPECS[code];
    let allowedPlans: string[] = [];
    try {
      allowedPlans = JSON.parse(String(row.allowed_plan_codes_json || '[]'));
    } catch {
      allowedPlans = [];
    }
    return {
      id: Number(row.id),
      gateway_code: code,
      provider_type: String(row.provider_type || code),
      display_name: String(row.display_name || code),
      is_enabled: Number(row.is_enabled),
      mode: (String(row.mode || 'TEST') === 'LIVE' ? 'LIVE' : 'TEST') as 'TEST' | 'LIVE',
      api_base_url: String(row.api_base_url || ''),
      webhook_url: String(row.webhook_url || ''),
      success_url: String(row.success_url || ''),
      cancel_url: String(row.cancel_url || ''),
      currency: String(row.currency || 'USD'),
      min_amount: Number(row.min_amount ?? 1),
      max_amount: Number(row.max_amount ?? 5000),
      merchant_id: String(row.merchant_id || ''),
      store_id: String(row.store_id || ''),
      allowed_plan_codes: allowedPlans,
      required_env_vars: creds.requiredEnvVars,
      credentials_configured: creds.configured,
      missing_env_vars: creds.missingEnvVars,
      supports_real_api: Boolean(spec?.supportsRealApi),
      instructions: String(row.instructions || ''),
      updated_at: String(row.updated_at || ''),
    };
  }

  public listPaymentGateways(includeDisabled = false, actorId?: number): PaymentGatewayConfig[] {
    if (includeDisabled && actorId !== undefined) {
      this.assertOwner(actorId);
    }
    const sql = includeDisabled
      ? 'SELECT * FROM payment_gateways ORDER BY id ASC'
      : 'SELECT * FROM payment_gateways WHERE is_enabled = 1 ORDER BY id ASC';
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapGatewayRow(r));
  }

  public getPaymentGateway(gatewayCode: string): PaymentGatewayConfig | null {
    const row = this.db
      .prepare('SELECT * FROM payment_gateways WHERE gateway_code = ?')
      .get(gatewayCode.trim().toUpperCase()) as Record<string, unknown> | undefined;
    return row ? this.mapGatewayRow(row) : null;
  }

  public updatePaymentGateway(
    actorId: number,
    gatewayCode: string,
    updates: Partial<{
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
  ): PaymentGatewayConfig {
    this.assertOwner(actorId);
    const code = gatewayCode.trim().toUpperCase();
    const existing = this.getPaymentGateway(code);
    if (!existing) throw new ValidationError(`Unknown payment gateway: ${code}`);

    const nextMode = updates.mode === 'LIVE' || updates.mode === 'TEST' ? updates.mode : existing.mode;
    const nextBaseUrl =
      updates.api_base_url !== undefined ? updates.api_base_url.trim() : existing.api_base_url;
    if (nextBaseUrl) {
      try {
        validateSafeGatewayUrl(nextBaseUrl);
      } catch (err) {
        throw new ValidationError(err instanceof Error ? err.message : 'Invalid gateway base URL.');
      }
    }

    const nextMin = updates.min_amount !== undefined ? Number(updates.min_amount) : existing.min_amount;
    const nextMax = updates.max_amount !== undefined ? Number(updates.max_amount) : existing.max_amount;
    if (!Number.isFinite(nextMin) || nextMin < 0 || !Number.isFinite(nextMax) || nextMax < nextMin) {
      throw new ValidationError('Minimum amount must be <= maximum amount.');
    }

    const allowedPlans =
      updates.allowed_plan_codes !== undefined
        ? updates.allowed_plan_codes.map((p) => p.trim().toUpperCase()).filter(Boolean)
        : existing.allowed_plan_codes;

    const nowIso = isoUtc();
    this.db
      .prepare(
        `UPDATE payment_gateways SET
          display_name = ?, is_enabled = ?, mode = ?, api_base_url = ?, webhook_url = ?,
          success_url = ?, cancel_url = ?, currency = ?, min_amount = ?, max_amount = ?,
          merchant_id = ?, store_id = ?, allowed_plan_codes_json = ?, instructions = ?, updated_at = ?
         WHERE gateway_code = ?`,
      )
      .run(
        updates.display_name !== undefined ? updates.display_name.trim() : existing.display_name,
        updates.is_enabled !== undefined ? (updates.is_enabled ? 1 : 0) : existing.is_enabled,
        nextMode,
        nextBaseUrl,
        updates.webhook_url !== undefined ? updates.webhook_url.trim() : existing.webhook_url,
        updates.success_url !== undefined ? updates.success_url.trim() : existing.success_url,
        updates.cancel_url !== undefined ? updates.cancel_url.trim() : existing.cancel_url,
        updates.currency !== undefined ? updates.currency.trim().toUpperCase() : existing.currency,
        nextMin,
        nextMax,
        updates.merchant_id !== undefined ? updates.merchant_id.trim() : existing.merchant_id,
        updates.store_id !== undefined ? updates.store_id.trim() : existing.store_id,
        JSON.stringify(allowedPlans),
        updates.instructions !== undefined ? updates.instructions.trim() : existing.instructions,
        nowIso,
        code,
      );

    this.logAudit(
      actorId,
      'UPDATE_GATEWAY',
      null,
      code,
      { is_enabled: existing.is_enabled, mode: existing.mode },
      { is_enabled: updates.is_enabled ?? existing.is_enabled, mode: nextMode },
      'SUCCESS',
    );
    return this.getPaymentGateway(code)!;
  }

  private mapManualMethodRow(row: Record<string, unknown>): ManualPaymentMethod {
    let allowedPlans: string[] = [];
    try {
      allowedPlans = JSON.parse(String(row.allowed_plan_codes_json || '[]'));
    } catch {
      allowedPlans = [];
    }
    return {
      id: Number(row.id),
      method_code: String(row.method_code),
      name: String(row.name),
      account_number: String(row.account_number || ''),
      account_type: String(row.account_type || 'Personal'),
      instructions: String(row.instructions || ''),
      reference_instructions: String(row.reference_instructions || ''),
      currency: String(row.currency || 'USD'),
      min_amount: Number(row.min_amount ?? 1),
      max_amount: Number(row.max_amount ?? 5000),
      require_proof: Number(row.require_proof ?? 1),
      allowed_plan_codes: allowedPlans,
      is_enabled: Number(row.is_enabled ?? 1),
      sort_order: Number(row.sort_order ?? 10),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  public listManualPaymentMethods(includeDisabled = false, actorId?: number): ManualPaymentMethod[] {
    if (includeDisabled && actorId !== undefined) {
      this.assertOwner(actorId);
    }
    const sql = includeDisabled
      ? 'SELECT * FROM manual_payment_methods ORDER BY sort_order ASC, id ASC'
      : 'SELECT * FROM manual_payment_methods WHERE is_enabled = 1 ORDER BY sort_order ASC, id ASC';
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapManualMethodRow(r));
  }

  public getManualPaymentMethod(idOrCode: number | string): ManualPaymentMethod | null {
    const row =
      typeof idOrCode === 'number'
        ? (this.db.prepare('SELECT * FROM manual_payment_methods WHERE id = ?').get(idOrCode) as
            | Record<string, unknown>
            | undefined)
        : (this.db
            .prepare('SELECT * FROM manual_payment_methods WHERE method_code = ? OR name = ?')
            .get(String(idOrCode).trim().toUpperCase(), String(idOrCode).trim()) as
            | Record<string, unknown>
            | undefined);
    return row ? this.mapManualMethodRow(row) : null;
  }

  public createManualPaymentMethod(
    actorId: number,
    input: {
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
  ): ManualPaymentMethod {
    this.assertOwner(actorId);
    const name = (input.name || '').trim();
    if (!name) throw new ValidationError('Method name is required.');
    if (!(input.account_number || '').trim()) {
      throw new ValidationError('Account number or wallet address is required.');
    }

    const baseCode =
      (input.method_code || name)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'METHOD';
    const exists = this.getManualPaymentMethod(baseCode);
    const methodCode = exists ? `${baseCode}_${crypto.randomBytes(2).toString('hex').toUpperCase()}` : baseCode;

    const minAmt = Number(input.min_amount ?? 1);
    const maxAmt = Number(input.max_amount ?? 5000);
    if (!Number.isFinite(minAmt) || minAmt < 0 || !Number.isFinite(maxAmt) || maxAmt < minAmt) {
      throw new ValidationError('Minimum amount must be <= maximum amount.');
    }

    const nowIso = isoUtc();
    const res = this.db
      .prepare(
        `INSERT INTO manual_payment_methods (
          method_code, name, account_number, account_type, instructions,
          reference_instructions, currency, min_amount, max_amount,
          require_proof, allowed_plan_codes_json, is_enabled, sort_order,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 50, ?, ?)`,
      )
      .run(
        methodCode,
        name,
        input.account_number.trim(),
        (input.account_type || 'Personal').trim(),
        (input.instructions || '').trim(),
        (input.reference_instructions || 'Submit Transaction ID').trim(),
        (input.currency || 'USD').trim().toUpperCase(),
        minAmt,
        maxAmt,
        input.require_proof !== undefined ? (input.require_proof ? 1 : 0) : 1,
        JSON.stringify((input.allowed_plan_codes || []).map((c) => c.trim().toUpperCase()).filter(Boolean)),
        input.is_enabled !== undefined ? (input.is_enabled ? 1 : 0) : 1,
        nowIso,
        nowIso,
      );

    this.logAudit(actorId, 'CREATE_MANUAL_METHOD', null, methodCode, null, { name }, 'SUCCESS');
    return this.getManualPaymentMethod(Number(res.lastInsertRowid))!;
  }

  public updateManualPaymentMethod(
    actorId: number,
    methodId: number,
    updates: Partial<{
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
  ): ManualPaymentMethod {
    this.assertOwner(actorId);
    const existing = this.getManualPaymentMethod(methodId);
    if (!existing) throw new ValidationError('Manual payment method not found.');

    const nextMin = updates.min_amount !== undefined ? Number(updates.min_amount) : existing.min_amount;
    const nextMax = updates.max_amount !== undefined ? Number(updates.max_amount) : existing.max_amount;
    if (!Number.isFinite(nextMin) || nextMin < 0 || !Number.isFinite(nextMax) || nextMax < nextMin) {
      throw new ValidationError('Minimum amount must be <= maximum amount.');
    }

    const nowIso = isoUtc();
    this.db
      .prepare(
        `UPDATE manual_payment_methods SET
          name = ?, account_number = ?, account_type = ?, instructions = ?,
          reference_instructions = ?, currency = ?, min_amount = ?, max_amount = ?,
          require_proof = ?, allowed_plan_codes_json = ?, is_enabled = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        updates.name !== undefined ? updates.name.trim() : existing.name,
        updates.account_number !== undefined ? updates.account_number.trim() : existing.account_number,
        updates.account_type !== undefined ? updates.account_type.trim() : existing.account_type,
        updates.instructions !== undefined ? updates.instructions.trim() : existing.instructions,
        updates.reference_instructions !== undefined
          ? updates.reference_instructions.trim()
          : existing.reference_instructions,
        updates.currency !== undefined ? updates.currency.trim().toUpperCase() : existing.currency,
        nextMin,
        nextMax,
        updates.require_proof !== undefined ? (updates.require_proof ? 1 : 0) : existing.require_proof,
        JSON.stringify(
          updates.allowed_plan_codes !== undefined
            ? updates.allowed_plan_codes.map((p) => p.trim().toUpperCase()).filter(Boolean)
            : existing.allowed_plan_codes,
        ),
        updates.is_enabled !== undefined ? (updates.is_enabled ? 1 : 0) : existing.is_enabled,
        nowIso,
        methodId,
      );

    this.logAudit(
      actorId,
      'UPDATE_MANUAL_METHOD',
      null,
      existing.method_code,
      { is_enabled: existing.is_enabled },
      { is_enabled: updates.is_enabled ?? existing.is_enabled },
      'SUCCESS',
    );
    return this.getManualPaymentMethod(methodId)!;
  }

  public deleteManualPaymentMethod(actorId: number, methodId: number): void {
    this.assertOwner(actorId);
    const existing = this.getManualPaymentMethod(methodId);
    if (!existing) throw new ValidationError('Manual payment method not found.');
    this.db.prepare('DELETE FROM manual_payment_methods WHERE id = ?').run(methodId);
    this.logAudit(actorId, 'DELETE_MANUAL_METHOD', null, existing.method_code, existing.name, null, 'SUCCESS');
  }

  public getEnabledPaymentOptionsForMember(planCode?: string): {
    paymentModeSetting: string;
    autoEnabled: boolean;
    manualEnabled: boolean;
    defaultPaymentMode: PaymentMode;
    gateways: PaymentGatewayConfig[];
    manualMethods: ManualPaymentMethod[];
  } {
    const modeSetting = this.getSetting('payment_mode', 'BOTH');
    const autoFlag = this.getSetting('auto_payments_enabled', '1') === '1' && modeSetting !== 'MANUAL';
    const manualFlag = this.getSetting('manual_payments_enabled', '1') === '1' && modeSetting !== 'AUTOMATIC';
    const cleanPlan = planCode ? planCode.trim().toUpperCase() : null;

    const gateways = autoFlag
      ? this.listPaymentGateways(false).filter(
          (g) => !cleanPlan || g.allowed_plan_codes.length === 0 || g.allowed_plan_codes.includes(cleanPlan),
        )
      : [];
    const manualMethods = manualFlag
      ? this.listManualPaymentMethods(false).filter(
          (m) => !cleanPlan || m.allowed_plan_codes.length === 0 || m.allowed_plan_codes.includes(cleanPlan),
        )
      : [];

    const defaultModeRaw = this.getSetting('default_payment_mode', 'MANUAL');
    const defaultPaymentMode: PaymentMode =
      defaultModeRaw === 'AUTOMATIC' && autoFlag ? 'AUTOMATIC' : manualFlag ? 'MANUAL' : 'AUTOMATIC';

    return {
      paymentModeSetting: modeSetting,
      autoEnabled: autoFlag,
      manualEnabled: manualFlag,
      defaultPaymentMode,
      gateways,
      manualMethods,
    };
  }

  // ------------------ Payment Notifications ------------------
  public emitPaymentNotification(
    recipientRole: 'USER' | 'OWNER',
    recipientUserId: number | null,
    eventType: string,
    paymentCode: string | null,
    title: string,
    message: string,
  ): void {
    const allowUser = this.getSetting('notify_user_payment_events', '1') === '1';
    const allowOwner = this.getSetting('notify_owner_payment_events', '1') === '1';
    if (recipientRole === 'USER' && !allowUser) return;
    if (recipientRole === 'OWNER' && !allowOwner) return;

    this.db
      .prepare(
        `INSERT INTO payment_notifications (
          recipient_role, recipient_user_id, event_type, payment_code, title, message, is_read, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(recipientRole, recipientUserId, eventType, paymentCode, title, message, isoUtc());
  }

  public listOwnerPaymentNotifications(actorId: number, limit = 40): PaymentNotificationEntry[] {
    this.assertOwner(actorId);
    return this.db
      .prepare("SELECT * FROM payment_notifications WHERE recipient_role = 'OWNER' ORDER BY id DESC LIMIT ?")
      .all(limit) as unknown as PaymentNotificationEntry[];
  }

  public listUserPaymentNotifications(userId: number, limit = 20): PaymentNotificationEntry[] {
    return this.db
      .prepare("SELECT * FROM payment_notifications WHERE recipient_role = 'USER' AND recipient_user_id = ? ORDER BY id DESC LIMIT ?")
      .all(Number(userId), limit) as unknown as PaymentNotificationEntry[];
  }

  // ------------------ Dual-Mode Payments (Automatic + Manual) ------------------
  private validateAmountAndCurrency(
    amountNet: number,
    currency: string,
    methodMin: number,
    methodMax: number,
  ): void {
    const allowedCurrencies = this.getSetting('allowed_currencies', 'USD,BDT,EUR')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (allowedCurrencies.length > 0 && !allowedCurrencies.includes(currency.toUpperCase())) {
      throw new ValidationError(`Currency ${currency} is not permitted (${allowedCurrencies.join(', ')}).`);
    }
    const globalMin = Number(this.getSetting('payment_min_amount', '1'));
    const globalMax = Number(this.getSetting('payment_max_amount', '5000'));
    const effMin = Math.max(0, globalMin, methodMin);
    const effMax = Math.min(globalMax, methodMax);
    if (amountNet > 0 && amountNet < effMin) {
      throw new ValidationError(`Minimum transaction amount is ${effMin.toFixed(2)} ${currency}.`);
    }
    if (amountNet > effMax) {
      throw new ValidationError(`Maximum transaction amount is ${effMax.toFixed(2)} ${currency}.`);
    }
  }

  public expireStalePaymentSessions(): number {
    const nowIso = isoUtc();
    const expiredRows = this.db
      .prepare(
        "SELECT payment_code, user_id FROM premium_payments WHERE payment_mode = 'AUTOMATIC' AND status IN ('CREATED', 'PROCESSING') AND expires_at IS NOT NULL AND expires_at <= ?",
      )
      .all(nowIso) as Array<{ payment_code: string; user_id: number }>;

    if (expiredRows.length === 0) return 0;
    this.db
      .prepare(
        "UPDATE premium_payments SET status = 'EXPIRED', verification_status = 'FAILED', updated_at = ? WHERE payment_mode = 'AUTOMATIC' AND status IN ('CREATED', 'PROCESSING') AND expires_at IS NOT NULL AND expires_at <= ?",
      )
      .run(nowIso, nowIso);

    for (const r of expiredRows) {
      this.emitPaymentNotification(
        'USER',
        r.user_id,
        'PAYMENT_EXPIRED',
        r.payment_code,
        'Payment Session Expired',
        `Your checkout session ${r.payment_code} expired before completion.`,
      );
    }
    return expiredRows.length;
  }

  public async initiateAutomaticPayment(input: {
    userId: number;
    planCode: string;
    gatewayCode: string;
    promoCode?: string | null;
    giftRecipientId?: number | null;
  }): Promise<PremiumPayment> {
    const options = this.getEnabledPaymentOptionsForMember(input.planCode);
    if (!options.autoEnabled) {
      throw new ValidationError('Automatic API payments are currently disabled by the Bot Owner.');
    }

    const plan = this.getPlan(undefined, input.planCode);
    if (!plan || plan.status !== 'ACTIVE') {
      throw new ValidationError('Selected package is not active.');
    }

    const gwCode = (input.gatewayCode || '').trim().toUpperCase();
    const gateway = options.gateways.find((g) => g.gateway_code === gwCode);
    if (!gateway) {
      throw new ValidationError(`Payment gateway ${gwCode || '(none)'} is disabled or not available for ${plan.plan_code}.`);
    }

    this.ensureMemberRecord(input.userId);
    const quote = input.giftRecipientId ? null : this.calculateUpgradeQuote(input.userId, plan.plan_code);
    const gross = quote ? quote.net_price : Number(plan.price.toFixed(2));
    let discount = 0;
    let appliedPromo: string | null = null;

    if (input.promoCode && input.promoCode.trim()) {
      const promo = this.validatePromoForUser(input.promoCode, input.userId, plan.plan_code);
      appliedPromo = promo.code;
      discount = evaluatePromoBenefit(gross, promo.discount_type, promo.discount_value).discountAmount;
    }

    const net = Number(Math.max(0, gross - discount).toFixed(2));
    if (net <= 0) {
      throw new ValidationError('Zero-amount upgrade requires no gateway charge; use Manual or Promo claim instead.');
    }
    this.validateAmountAndCurrency(net, plan.currency, gateway.min_amount, gateway.max_amount);

    const paymentCode = `PAY-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const giftCode = input.giftRecipientId ? `GIFT-${crypto.randomBytes(4).toString('hex').toUpperCase()}` : null;
    const purpose = input.giftRecipientId ? 'GIFT' : 'SUBSCRIBE';
    const expiryMinutes = Math.max(5, Number(this.getSetting('payment_session_expiry_minutes', '30')));
    const nowDt = new Date();
    const nowIso = isoUtc(nowDt);
    const expIso = isoUtc(new Date(nowDt.getTime() + expiryMinutes * 60_000));

    this.db
      .prepare(
        `INSERT INTO premium_payments (
          payment_code, user_id, plan_id, purpose, payment_mode, method_type, gateway_code,
          amount_gross, discount_amount, amount_net, currency, tx_reference, proof_text,
          status, verification_status, owner_review_status, refund_status, expires_at,
          promo_code, gift_code, idempotency_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'AUTOMATIC', 'AUTOMATIC', ?, ?, ?, ?, ?, NULL, 'Automatic API Checkout', 'CREATED', 'UNVERIFIED', 'N/A', 'NONE', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        paymentCode,
        Number(input.userId),
        plan.id,
        purpose,
        gateway.gateway_code,
        gross,
        discount,
        net,
        plan.currency,
        expIso,
        appliedPromo,
        giftCode,
        `IDEM-${paymentCode}`,
        nowIso,
        nowIso,
      );

    const appBase = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const successUrl = gateway.success_url || `${appBase}/payment/success`;
    const cancelUrl = gateway.cancel_url || `${appBase}/payment/cancel`;

    try {
      const session = await initiateGatewayCheckoutSession(gateway, {
        paymentCode,
        userId: Number(input.userId),
        planCode: plan.plan_code,
        planName: plan.name,
        amount: net,
        currency: plan.currency,
        successUrl,
        cancelUrl,
      });

      this.db
        .prepare(
          `UPDATE premium_payments SET
            status = 'PROCESSING', checkout_url = ?, external_session_id = ?, updated_at = ?
           WHERE payment_code = ?`,
        )
        .run(session.checkoutUrl, session.externalSessionId, isoUtc(), paymentCode);

      this.db
        .prepare(
          `INSERT INTO payment_transactions (
            payment_code, user_id, event_type, external_tx_id, amount, currency, raw_meta_json, created_at
          ) VALUES (?, ?, 'SESSION_CREATED', ?, ?, ?, ?, ?)`,
        )
        .run(
          paymentCode,
          Number(input.userId),
          `SESS-${session.externalSessionId}`,
          net,
          plan.currency,
          JSON.stringify({ gateway: gateway.gateway_code, status: session.externalStatus }),
          isoUtc(),
        );

      this.emitPaymentNotification(
        'USER',
        Number(input.userId),
        'PAYMENT_INITIATED',
        paymentCode,
        `Payment Initiated · ${paymentCode}`,
        `Complete your ${net.toFixed(2)} ${plan.currency} checkout on ${gateway.display_name}.`,
      );

      return this.getPayment(paymentCode)!;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Gateway session failed.';
      this.db
        .prepare(
          "UPDATE premium_payments SET status = 'FAILED', verification_status = 'FAILED', review_note = ?, updated_at = ? WHERE payment_code = ?",
        )
        .run(errMsg, isoUtc(), paymentCode);

      this.emitPaymentNotification(
        'USER',
        Number(input.userId),
        'PAYMENT_FAILED',
        paymentCode,
        `Checkout Failed · ${paymentCode}`,
        this.getSetting('payment_failed_message', errMsg),
      );
      this.emitPaymentNotification(
        'OWNER',
        null,
        'AUTO_PAYMENT_FAILURE',
        paymentCode,
        `Automatic Checkout Failure (${gateway.gateway_code})`,
        `User ${input.userId} failed initiating ${paymentCode}: ${errMsg}`,
      );
      throw new ValidationError(errMsg);
    }
  }

  public completeVerifiedAutomaticPayment(input: {
    paymentCode: string;
    externalTxId: string;
    verifiedAmount: number;
    verifiedCurrency: string;
    gatewayCode: string;
    rawMeta?: Record<string, unknown>;
  }): { ok: boolean; alreadyProcessed?: boolean; message: string; payment?: PremiumPayment } {
    const nowIso = isoUtc();
    const cleanCode = input.paymentCode.trim();
    const cleanTx = input.externalTxId.trim();

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const pay = this.db
        .prepare('SELECT * FROM premium_payments WHERE payment_code = ?')
        .get(cleanCode) as PremiumPayment | undefined;
      if (!pay) {
        this.db.exec('ROLLBACK;');
        return { ok: false, message: 'Payment order not found.' };
      }

      if (pay.status === 'PAID' || pay.status === 'APPROVED') {
        this.db.exec('COMMIT;');
        return {
          ok: true,
          alreadyProcessed: true,
          message: `Payment ${cleanCode} was already verified and activated.`,
          payment: this.getPayment(cleanCode)!,
        };
      }

      // Check idempotency across external transaction IDs
      const existingTx = this.db
        .prepare("SELECT payment_code FROM payment_transactions WHERE external_tx_id = ? AND event_type = 'PAID'")
        .get(cleanTx) as { payment_code: string } | undefined;
      if (existingTx) {
        this.db.exec('ROLLBACK;');
        this.emitPaymentNotification(
          'OWNER',
          null,
          'DUPLICATE_TX_ATTEMPT',
          cleanCode,
          `Duplicate External TX Detected (${cleanTx})`,
          `External TX ${cleanTx} already settled payment ${existingTx.payment_code}. Blocked duplicate activation on ${cleanCode}.`,
        );
        return { ok: false, message: `Duplicate external transaction ID ${cleanTx} blocked.` };
      }

      // Verify exact amount & currency match
      const amountDelta = Math.abs(Number(input.verifiedAmount) - Number(pay.amount_net));
      if (amountDelta > 0.02 || input.verifiedCurrency.trim().toUpperCase() !== pay.currency.toUpperCase()) {
        this.db
          .prepare(
            "UPDATE premium_payments SET status = 'FAILED', verification_status = 'FAILED', review_note = ?, updated_at = ? WHERE payment_code = ?",
          )
          .run(
            `Amount/currency mismatch: expected ${pay.amount_net} ${pay.currency}, got ${input.verifiedAmount} ${input.verifiedCurrency}`,
            nowIso,
            cleanCode,
          );
        this.db.exec('COMMIT;');
        this.emitPaymentNotification(
          'OWNER',
          null,
          'SUSPICIOUS_ACTIVITY',
          cleanCode,
          `Suspicious Amount/Currency Mismatch · ${cleanCode}`,
          `Expected ${pay.amount_net} ${pay.currency}, provider verified ${input.verifiedAmount} ${input.verifiedCurrency}. Activation blocked.`,
        );
        return { ok: false, message: 'Verified amount or currency mismatch — activation blocked.' };
      }

      const plan = this.getPlan(pay.plan_id);
      if (!plan) {
        this.db.exec('ROLLBACK;');
        return { ok: false, message: 'Associated package not found.' };
      }

      const updateRes = this.db
        .prepare(
          `UPDATE premium_payments SET
            status = 'PAID', verification_status = 'VERIFIED', owner_review_status = 'N/A',
            tx_reference = ?, paid_at = ?, review_note = ?, updated_at = ?
           WHERE payment_code = ? AND status IN ('CREATED', 'PENDING', 'PROCESSING')`,
        )
        .run(
          cleanTx,
          nowIso,
          `Verified automatically via ${input.gatewayCode}`,
          nowIso,
          cleanCode,
        );

      if (updateRes.changes === 0) {
        this.db.exec('COMMIT;');
        return { ok: true, alreadyProcessed: true, message: 'Payment already finalized.' };
      }

      this.db
        .prepare(
          `INSERT INTO payment_transactions (
            payment_code, user_id, event_type, external_tx_id, amount, currency, raw_meta_json, created_at
          ) VALUES (?, ?, 'PAID', ?, ?, ?, ?, ?)`,
        )
        .run(
          cleanCode,
          pay.user_id,
          cleanTx,
          pay.amount_net,
          pay.currency,
          JSON.stringify(input.rawMeta || { gateway: input.gatewayCode }),
          nowIso,
        );

      let bonusDays = 0;
      if (pay.promo_code) {
        const pRow = this.db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(pay.promo_code) as PromoCode | undefined;
        if (pRow) {
          if (pRow.discount_type === 'BONUS_DAYS') bonusDays = Math.floor(pRow.discount_value);
          this.db.prepare('UPDATE promo_codes SET used_count = used_count + 1 WHERE code = ?').run(pRow.code);
          this.db
            .prepare(
              'INSERT INTO promo_redemptions (promo_code, user_id, payment_code, benefit_summary, redeemed_at) VALUES (?, ?, ?, ?, ?)',
            )
            .run(pRow.code, pay.user_id, pay.payment_code, `${pRow.discount_type}:${pRow.discount_value}`, nowIso);
        }
      }

      this.db.exec('COMMIT;');

      let subId: number | null = null;
      if (pay.purpose !== 'GIFT') {
        const totalDays =
          plan.duration_days !== null ? plan.duration_days + bonusDays : bonusDays > 0 ? bonusDays : null;
        const sub = this.grantOrSetSubscription(pay.user_id, plan.plan_code, totalDays, pay.payment_code, null, 'AUTO_PAYMENT_PAID');
        subId = sub.id;
        this.db.prepare('UPDATE premium_payments SET subscription_id = ? WHERE payment_code = ?').run(subId, cleanCode);
      }

      this.logAudit(0, 'AUTO_PAYMENT_VERIFIED', pay.user_id, cleanCode, 'PROCESSING', 'PAID', 'SUCCESS');
      this.emitPaymentNotification(
        'USER',
        pay.user_id,
        'PAYMENT_SUCCESSFUL',
        cleanCode,
        `Membership Activated · ${plan.plan_code}`,
        this.getSetting(
          'payment_confirmation_message',
          `Your ${plan.plan_code} membership is now active!`,
        ),
      );
      this.emitPaymentNotification(
        'OWNER',
        null,
        'AUTO_PAYMENT_SUCCESS',
        cleanCode,
        `Automatic Payment Verified · $${pay.amount_net.toFixed(2)}`,
        `User ${pay.user_id} paid ${pay.amount_net.toFixed(2)} ${pay.currency} via ${input.gatewayCode} (${cleanTx}).`,
      );

      return {
        ok: true,
        message: `Automatic payment ${cleanCode} verified and subscription activated.`,
        payment: this.getPayment(cleanCode)!,
      };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public async verifyAutomaticPaymentStatus(
    paymentCode: string,
    extraParams: { sessionId?: string; valId?: string } = {},
  ): Promise<{ ok: boolean; message: string; payment: PremiumPayment }> {
    this.expireStalePaymentSessions();
    const pay = this.getPayment(paymentCode);
    if (!pay) throw new ValidationError('Payment not found.');
    if (pay.payment_mode !== 'AUTOMATIC') {
      throw new ValidationError('Only automatic API payments can be verified automatically.');
    }
    if (pay.status === 'PAID' || pay.status === 'APPROVED') {
      return { ok: true, message: `Payment ${pay.payment_code} is already verified and active.`, payment: pay };
    }
    const gateway = pay.gateway_code ? this.getPaymentGateway(pay.gateway_code) : null;
    if (!gateway) throw new ValidationError('Associated payment gateway not found.');

    const verification = await verifyGatewayTransactionServerSide(gateway, {
      paymentCode: pay.payment_code,
      externalSessionId: extraParams.sessionId || pay.external_session_id,
      valId: extraParams.valId,
    });

    if (verification.verifiedPaid) {
      const settled = this.completeVerifiedAutomaticPayment({
        paymentCode: pay.payment_code,
        externalTxId: verification.externalTxId,
        verifiedAmount: verification.amount,
        verifiedCurrency: verification.currency,
        gatewayCode: gateway.gateway_code,
        rawMeta: verification.rawSummary,
      });
      return {
        ok: settled.ok,
        message: settled.message,
        payment: settled.payment || this.getPayment(pay.payment_code)!,
      };
    }

    if (verification.status === 'FAILED' || verification.status === 'CANCELLED' || verification.status === 'EXPIRED') {
      this.db
        .prepare('UPDATE premium_payments SET status = ?, verification_status = ?, updated_at = ? WHERE payment_code = ?')
        .run(verification.status, 'FAILED', isoUtc(), pay.payment_code);
      this.emitPaymentNotification(
        'USER',
        pay.user_id,
        verification.status === 'EXPIRED' ? 'PAYMENT_EXPIRED' : 'PAYMENT_FAILED',
        pay.payment_code,
        `Payment ${verification.status}`,
        this.getSetting('payment_failed_message', `Payment ${pay.payment_code} ${verification.status.toLowerCase()}.`),
      );
    }

    return {
      ok: false,
      message: `Gateway status for ${pay.payment_code} is ${verification.status}. Subscription remains inactive until confirmed.`,
      payment: this.getPayment(pay.payment_code)!,
    };
  }

  public createManualPayment(input: {
    userId: number;
    planCode: string;
    methodName: string;
    txReference: string;
    proofText: string;
    promoCode?: string | null;
    giftRecipientId?: number | null;
  }): PremiumPayment {
    const options = this.getEnabledPaymentOptionsForMember(input.planCode);
    if (!options.manualEnabled) {
      throw new ValidationError('Manual payments are currently disabled by the Bot Owner.');
    }

    const plan = this.getPlan(undefined, input.planCode);
    if (!plan || plan.status !== 'ACTIVE') {
      throw new ValidationError('Selected package is not active.');
    }

    const cleanMethodInput = (input.methodName || '').trim();
    const cleanTxRef = (input.txReference || '').trim();
    if (!cleanMethodInput || !cleanTxRef) {
      throw new ValidationError('Payment method and transaction reference are required.');
    }

    // Match configured manual method (when present) or allow legacy method label when matching disabled check
    const matchedMethod =
      options.manualMethods.find(
        (m) =>
          m.method_code.toUpperCase() === cleanMethodInput.toUpperCase() ||
          m.name.toLowerCase() === cleanMethodInput.toLowerCase(),
      ) || null;

    if (options.manualMethods.length > 0 && !matchedMethod) {
      const existsDisabled = this.getManualPaymentMethod(cleanMethodInput);
      if (existsDisabled) {
        throw new ValidationError(`Manual payment method "${existsDisabled.name}" is disabled or unavailable for ${plan.plan_code}.`);
      }
    }

    const proofRequired =
      matchedMethod !== null
        ? Boolean(matchedMethod.require_proof)
        : this.getSetting('manual_require_proof', '1') === '1';
    if (proofRequired && !(input.proofText || '').trim()) {
      throw new ValidationError('Payment proof or sender note is required for manual verification.');
    }

    this.ensureMemberRecord(input.userId);
    const quote = input.giftRecipientId ? null : this.calculateUpgradeQuote(input.userId, plan.plan_code);
    const gross = quote ? quote.net_price : Number(plan.price.toFixed(2));
    let discount = 0;
    let appliedPromo: string | null = null;

    if (input.promoCode && input.promoCode.trim()) {
      const promo = this.validatePromoForUser(input.promoCode, input.userId, plan.plan_code);
      appliedPromo = promo.code;
      const benefit = evaluatePromoBenefit(gross, promo.discount_type, promo.discount_value);
      discount = benefit.discountAmount;
    }

    const net = Number(Math.max(0, gross - discount).toFixed(2));
    const methodCodeOrName = matchedMethod ? matchedMethod.method_code : cleanMethodInput;
    if (matchedMethod) {
      this.validateAmountAndCurrency(net, plan.currency, matchedMethod.min_amount, matchedMethod.max_amount);
    }

    // Duplicate transaction reference guard
    const dupRow = this.db
      .prepare(
        "SELECT payment_code, user_id, status FROM premium_payments WHERE gateway_code = ? AND tx_reference = ? AND status IN ('PENDING', 'PROCESSING', 'PAID', 'APPROVED')",
      )
      .get(methodCodeOrName, cleanTxRef) as { payment_code: string; user_id: number; status: string } | undefined;

    if (dupRow) {
      this.emitPaymentNotification(
        'OWNER',
        null,
        'DUPLICATE_TX_ATTEMPT',
        dupRow.payment_code,
        `Duplicate TX Reference Blocked (${cleanTxRef})`,
        `User ${input.userId} attempted to reuse TX "${cleanTxRef}" on ${methodCodeOrName} (already used by ${dupRow.payment_code}).`,
      );
      throw new ValidationError(`Transaction ID "${cleanTxRef}" has already been submitted (${dupRow.payment_code}).`);
    }

    const paymentCode = `PAY-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const giftCode = input.giftRecipientId ? `GIFT-${crypto.randomBytes(4).toString('hex').toUpperCase()}` : null;
    const purpose = input.giftRecipientId ? 'GIFT' : 'SUBSCRIBE';
    const nowIso = isoUtc();

    this.db
      .prepare(
        `INSERT INTO premium_payments (
          payment_code, user_id, plan_id, purpose, payment_mode, method_type, gateway_code,
          amount_gross, discount_amount, amount_net, currency, tx_reference,
          proof_text, status, verification_status, owner_review_status, refund_status,
          promo_code, gift_code, idempotency_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'MANUAL', 'MANUAL', ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'PENDING_REVIEW', 'PENDING', 'NONE', ?, ?, ?, ?, ?)`,
      )
      .run(
        paymentCode,
        Number(input.userId),
        plan.id,
        purpose,
        methodCodeOrName,
        gross,
        discount,
        net,
        plan.currency,
        cleanTxRef,
        (input.proofText || '').trim(),
        appliedPromo,
        giftCode,
        `IDEM-${paymentCode}`,
        nowIso,
        nowIso,
      );

    if (input.giftRecipientId && giftCode) {
      const gExp = isoUtc(new Date(Date.now() + Number(this.getSetting('gift_expiry_days', '14')) * 86_400_000));
      const gDays = plan.duration_days ?? Number(this.getSetting('gift_default_days', '30'));
      this.db
        .prepare(
          `INSERT INTO gift_subscriptions (
            gift_code, giver_id, recipient_id, plan_id, duration_days, is_free_grant, status, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, 0, 'PENDING', ?, ?)`,
        )
        .run(giftCode, Number(input.userId), Number(input.giftRecipientId), plan.id, gDays, gExp, nowIso);
    }

    this.emitPaymentNotification(
      'USER',
      Number(input.userId),
      'PAYMENT_PENDING',
      paymentCode,
      `Payment Submitted · ${paymentCode}`,
      `Your manual payment (${net.toFixed(2)} ${plan.currency}) via ${matchedMethod?.name || methodCodeOrName} is awaiting Owner review.`,
    );
    this.emitPaymentNotification(
      'OWNER',
      null,
      'NEW_MANUAL_PAYMENT',
      paymentCode,
      `New Manual Payment · ${paymentCode}`,
      `User ${input.userId} submitted ${net.toFixed(2)} ${plan.currency} via ${methodCodeOrName} (TX: ${cleanTxRef}).`,
    );

    return this.getPayment(paymentCode)!;
  }

  public getPayment(paymentCode: string): PremiumPayment | null {
    const row = this.db
      .prepare(
        `SELECT p.*, pl.plan_code, pl.name AS plan_name,
                COALESCE(m.name, 'User ' || p.user_id) AS member_name,
                COALESCE(m.username, 'None') AS member_username
         FROM premium_payments p
         LEFT JOIN premium_plans pl ON pl.id = p.plan_id
         LEFT JOIN bot_members m ON m.user_id = p.user_id
         WHERE p.payment_code = ?`,
      )
      .get(paymentCode.trim()) as unknown as PremiumPayment | undefined;
    return row ?? null;
  }

  public listPayments(
    statusFilter = 'ALL',
    modeFilter: 'ALL' | PaymentMode = 'ALL',
    search = '',
    userIdFilter?: number,
  ): PremiumPayment[] {
    this.expireStalePaymentSessions();
    const rows = this.db
      .prepare(
        `SELECT p.*, pl.plan_code, pl.name AS plan_name,
                COALESCE(m.name, 'User ' || p.user_id) AS member_name,
                COALESCE(m.username, 'None') AS member_username
         FROM premium_payments p
         LEFT JOIN premium_plans pl ON pl.id = p.plan_id
         LEFT JOIN bot_members m ON m.user_id = p.user_id
         ORDER BY p.id DESC`,
      )
      .all() as unknown as PremiumPayment[];

    let filtered = rows;
    if (statusFilter && statusFilter !== 'ALL') {
      if (statusFilter === 'PAID' || statusFilter === 'APPROVED') {
        filtered = filtered.filter((p) => p.status === 'PAID' || p.status === 'APPROVED');
      } else {
        filtered = filtered.filter((p) => p.status === statusFilter);
      }
    }
    if (modeFilter !== 'ALL') {
      filtered = filtered.filter((p) => p.payment_mode === modeFilter);
    }
    if (userIdFilter !== undefined && Number.isFinite(userIdFilter)) {
      filtered = filtered.filter((p) => Number(p.user_id) === Number(userIdFilter));
    }
    const q = search.trim().toLowerCase();
    if (q) {
      filtered = filtered.filter(
        (p) =>
          p.payment_code.toLowerCase().includes(q) ||
          String(p.user_id).includes(q) ||
          (p.tx_reference || '').toLowerCase().includes(q) ||
          (p.gateway_code || '').toLowerCase().includes(q) ||
          (p.plan_code || '').toLowerCase().includes(q) ||
          (p.member_name || '').toLowerCase().includes(q) ||
          (p.proof_text || '').toLowerCase().includes(q),
      );
    }
    return filtered;
  }

  public approvePayment(paymentCode: string, actorId: number, note = ''): { ok: boolean; message: string } {
    this.assertOwner(actorId);
    const nowIso = isoUtc();

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const pay = this.db.prepare('SELECT * FROM premium_payments WHERE payment_code = ?').get(paymentCode.trim()) as
        | PremiumPayment
        | undefined;
      if (!pay) {
        this.db.exec('ROLLBACK;');
        return { ok: false, message: 'Payment not found.' };
      }
      if (pay.status !== 'PENDING') {
        this.db.exec('ROLLBACK;');
        return { ok: false, message: `Payment already processed (${pay.status}). Duplicate approval blocked.` };
      }

      const plan = this.getPlan(pay.plan_id);
      if (!plan) {
        this.db.exec('ROLLBACK;');
        return { ok: false, message: 'Associated package not found.' };
      }

      this.db
        .prepare(
          `UPDATE premium_payments SET
            status = 'PAID', verification_status = 'VERIFIED', owner_review_status = 'APPROVED',
            paid_at = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ?
           WHERE payment_code = ? AND status = 'PENDING'`,
        )
        .run(nowIso, actorId, nowIso, note, nowIso, pay.payment_code);

      this.db
        .prepare(
          `INSERT OR IGNORE INTO payment_transactions (
            payment_code, user_id, event_type, external_tx_id, amount, currency, raw_meta_json, created_at
          ) VALUES (?, ?, 'PAID', ?, ?, ?, ?, ?)`,
        )
        .run(
          pay.payment_code,
          pay.user_id,
          pay.tx_reference ? `${pay.gateway_code || 'MANUAL'}:${pay.tx_reference}` : `MANUAL:${pay.payment_code}`,
          pay.amount_net,
          pay.currency,
          JSON.stringify({ actorId, note }),
          nowIso,
        );

      let bonusDays = 0;
      if (pay.promo_code) {
        const pRow = this.db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(pay.promo_code) as PromoCode | undefined;
        if (pRow) {
          if (pRow.discount_type === 'BONUS_DAYS') bonusDays = Math.floor(pRow.discount_value);
          this.db.prepare('UPDATE promo_codes SET used_count = used_count + 1 WHERE code = ?').run(pRow.code);
          this.db
            .prepare(
              'INSERT INTO promo_redemptions (promo_code, user_id, payment_code, benefit_summary, redeemed_at) VALUES (?, ?, ?, ?, ?)',
            )
            .run(pRow.code, pay.user_id, pay.payment_code, `${pRow.discount_type}:${pRow.discount_value}`, nowIso);
        }
      }

      if (pay.purpose !== 'GIFT') {
        const totalDays =
          plan.duration_days !== null ? plan.duration_days + bonusDays : bonusDays > 0 ? bonusDays : null;
        this.db.exec('COMMIT;');
        const sub = this.grantOrSetSubscription(pay.user_id, plan.plan_code, totalDays, pay.payment_code, actorId, 'PAYMENT_APPROVED');
        this.db.prepare('UPDATE premium_payments SET subscription_id = ? WHERE payment_code = ?').run(sub.id, pay.payment_code);
        this.logAudit(actorId, 'APPROVE_PAYMENT', pay.user_id, pay.payment_code, 'PENDING', 'PAID', 'SUCCESS');
        this.emitPaymentNotification(
          'USER',
          pay.user_id,
          'PAYMENT_SUCCESSFUL',
          pay.payment_code,
          `Payment Approved · ${plan.plan_code}`,
          this.getSetting('payment_confirmation_message', `Payment ${pay.payment_code} approved. Membership active!`),
        );
        return { ok: true, message: `Payment ${pay.payment_code} approved and subscription activated.` };
      }

      this.logAudit(actorId, 'APPROVE_PAYMENT', pay.user_id, pay.payment_code, 'PENDING', 'PAID', 'SUCCESS');
      this.db.exec('COMMIT;');
      this.emitPaymentNotification(
        'USER',
        pay.user_id,
        'PAYMENT_SUCCESSFUL',
        pay.payment_code,
        `Gift Payment Approved`,
        `Gift payment ${pay.payment_code} approved.`,
      );
      return { ok: true, message: `Gift payment ${pay.payment_code} approved.` };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public requestPaymentMoreInfo(
    paymentCode: string,
    actorId: number,
    questionNote: string,
  ): { ok: boolean; message: string } {
    this.assertOwner(actorId);
    const pay = this.getPayment(paymentCode);
    if (!pay) return { ok: false, message: 'Payment not found.' };
    if (pay.status !== 'PENDING') {
      return { ok: false, message: 'Additional info can only be requested on pending payments.' };
    }
    const cleanNote = questionNote.trim() || 'Please clarify your transaction ID or upload clearer proof.';
    const nowIso = isoUtc();

    this.db
      .prepare(
        "UPDATE premium_payments SET verification_status = 'INFO_REQUESTED', owner_review_status = 'INFO_REQUESTED', reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ? WHERE payment_code = ?",
      )
      .run(actorId, nowIso, cleanNote, nowIso, pay.payment_code);

    this.logAudit(actorId, 'REQUEST_PAYMENT_INFO', pay.user_id, pay.payment_code, pay.verification_status, 'INFO_REQUESTED', 'SUCCESS');
    this.emitPaymentNotification(
      'USER',
      pay.user_id,
      'PAYMENT_PENDING',
      pay.payment_code,
      `Owner Requested More Info · ${pay.payment_code}`,
      cleanNote,
    );
    return { ok: true, message: `Requested additional information for ${pay.payment_code}.` };
  }

  public updatePaymentInternalNote(
    paymentCode: string,
    actorId: number,
    internalNote: string,
  ): PremiumPayment {
    this.assertOwner(actorId);
    const pay = this.getPayment(paymentCode);
    if (!pay) throw new ValidationError('Payment not found.');
    this.db
      .prepare('UPDATE premium_payments SET internal_note = ?, updated_at = ? WHERE payment_code = ?')
      .run(internalNote.trim(), isoUtc(), pay.payment_code);
    this.logAudit(actorId, 'PAYMENT_INTERNAL_NOTE', pay.user_id, pay.payment_code, pay.internal_note, internalNote.trim(), 'SUCCESS');
    return this.getPayment(pay.payment_code)!;
  }

  public requestRefundByUser(userId: number, paymentCode: string, reason: string): { ok: boolean; message: string } {
    const pay = this.getPayment(paymentCode);
    if (!pay || Number(pay.user_id) !== Number(userId)) {
      return { ok: false, message: 'Payment not found for this user.' };
    }
    if (pay.status !== 'PAID' && pay.status !== 'APPROVED') {
      return { ok: false, message: 'Only verified paid transactions can be requested for refund.' };
    }
    if (pay.refund_status === 'REFUNDED') {
      return { ok: false, message: 'This payment has already been refunded.' };
    }
    this.db
      .prepare("UPDATE premium_payments SET refund_status = 'REQUESTED', updated_at = ? WHERE payment_code = ?")
      .run(isoUtc(), pay.payment_code);

    this.emitPaymentNotification(
      'OWNER',
      null,
      'REFUND_REQUEST',
      pay.payment_code,
      `Refund Requested · ${pay.payment_code}`,
      `User ${userId} requested refund of $${pay.amount_net.toFixed(2)} ${pay.currency}: ${reason || 'No reason provided'}`,
    );
    return { ok: true, message: `Refund request submitted for ${pay.payment_code}.` };
  }

  public rejectOrRefundPayment(
    paymentCode: string,
    actorId: number,
    newStatus: 'REJECTED' | 'REFUNDED' = 'REJECTED',
    note = '',
    revokeOnRefund = true,
  ): { ok: boolean; message: string } {
    this.assertOwner(actorId);
    const pay = this.getPayment(paymentCode);
    if (!pay) return { ok: false, message: 'Payment not found.' };
    const nowIso = isoUtc();

    if (newStatus === 'REJECTED') {
      this.db
        .prepare(
          `UPDATE premium_payments SET
            status = 'REJECTED', verification_status = 'FAILED', owner_review_status = 'REJECTED',
            reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ?
           WHERE payment_code = ?`,
        )
        .run(actorId, nowIso, note, nowIso, pay.payment_code);

      this.emitPaymentNotification(
        'USER',
        pay.user_id,
        'PAYMENT_REJECTED',
        pay.payment_code,
        `Payment Rejected · ${pay.payment_code}`,
        note ? `Reason: ${note}` : 'Your manual payment could not be verified.',
      );
    } else {
      this.db
        .prepare(
          `UPDATE premium_payments SET
            status = 'REFUNDED', owner_review_status = 'REFUNDED', refund_status = 'REFUNDED',
            reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ?
           WHERE payment_code = ?`,
        )
        .run(actorId, nowIso, note, nowIso, pay.payment_code);

      if (revokeOnRefund) {
        const active = this.getActiveSubscription(pay.user_id);
        if (active && active.payment_ref === pay.payment_code) {
          this.revokeToFree(pay.user_id, actorId);
        }
      }

      this.emitPaymentNotification(
        'USER',
        pay.user_id,
        'REFUND_PROCESSED',
        pay.payment_code,
        `Refund Processed · ${pay.payment_code}`,
        `Refund of ${pay.amount_net.toFixed(2)} ${pay.currency} processed${note ? ` (${note})` : ''}.`,
      );
    }

    this.logAudit(actorId, `PAYMENT_${newStatus}`, pay.user_id, pay.payment_code, pay.status, newStatus, 'SUCCESS');
    return { ok: true, message: `Payment ${pay.payment_code} marked as ${newStatus}.` };
  }

  // ------------------ Promo Codes ------------------
  public createPromoCode(
    actorId: number,
    code: string,
    discountType: PromoDiscountType,
    discountValue: number,
    applicablePlanCode?: string | null,
    maxUses = 100,
    perUserLimit = 1,
    daysValid: number | null = 30,
  ): PromoCode {
    this.assertOwner(actorId);
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) throw new ValidationError('Promo code cannot be empty.');
    if (!['PERCENT', 'FIXED', 'BONUS_DAYS', 'FREE_TRIAL'].includes(discountType)) {
      throw new ValidationError('Invalid promo discount type.');
    }
    const expIso = daysValid && daysValid > 0 ? isoUtc(new Date(Date.now() + daysValid * 86_400_000)) : null;
    const planFilter =
      applicablePlanCode && applicablePlanCode.trim().toUpperCase() !== 'ALL'
        ? applicablePlanCode.trim().toUpperCase()
        : null;
    const nowIso = isoUtc();

    this.db
      .prepare(
        `INSERT INTO promo_codes (
          code, discount_type, discount_value, applicable_plan_code,
          max_uses, per_user_limit, used_count, expires_at, is_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1, ?)`,
      )
      .run(cleanCode, discountType, discountValue, planFilter, maxUses, perUserLimit, expIso, nowIso);

    this.logAudit(actorId, 'CREATE_PROMO', null, cleanCode, null, { discountType, discountValue }, 'SUCCESS');
    return this.db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(cleanCode) as unknown as PromoCode;
  }

  public listPromoCodes(): PromoCode[] {
    return this.db.prepare('SELECT * FROM promo_codes ORDER BY id DESC').all() as unknown as PromoCode[];
  }

  public togglePromoCode(actorId: number, code: string): PromoCode {
    this.assertOwner(actorId);
    const clean = code.trim().toUpperCase();
    const row = this.db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(clean) as PromoCode | undefined;
    if (!row) throw new ValidationError('Promo code not found.');
    const next = row.is_active ? 0 : 1;
    this.db.prepare('UPDATE promo_codes SET is_active = ? WHERE code = ?').run(next, clean);
    this.logAudit(actorId, 'TOGGLE_PROMO', null, clean, row.is_active, next, 'SUCCESS');
    return this.db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(clean) as unknown as PromoCode;
  }

  public validatePromoForUser(code: string, userId: number, planCode?: string | null): PromoCode {
    const clean = code.trim().toUpperCase();
    const row = this.db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(clean) as PromoCode | undefined;
    if (!row) throw new ValidationError('Promo code not found.');
    if (!row.is_active) throw new ValidationError('Promo code is disabled.');
    if (row.expires_at) {
      const exp = parseIsoUtc(row.expires_at);
      if (exp && exp.getTime() <= Date.now()) throw new ValidationError('Promo code has expired.');
    }
    if (row.used_count >= row.max_uses) throw new ValidationError('Promo code usage limit reached.');
    const userUses = this.db
      .prepare('SELECT COUNT(*) AS c FROM promo_redemptions WHERE promo_code = ? AND user_id = ?')
      .get(row.code, Number(userId)) as { c: number };
    if (userUses.c >= row.per_user_limit) {
      throw new ValidationError('You have already reached the redemption limit for this promo code.');
    }
    if (row.applicable_plan_code && planCode && row.applicable_plan_code !== planCode.toUpperCase()) {
      throw new ValidationError(`Promo code only applies to ${row.applicable_plan_code}.`);
    }
    return row;
  }

  public redeemPromoCode(userId: number, code: string): { ok: boolean; message: string } {
    try {
      const promo = this.validatePromoForUser(code, userId, null);
      const nowIso = isoUtc();

      this.db.prepare('UPDATE promo_codes SET used_count = used_count + 1 WHERE code = ?').run(promo.code);
      this.db
        .prepare(
          'INSERT INTO promo_redemptions (promo_code, user_id, payment_code, benefit_summary, redeemed_at) VALUES (?, ?, NULL, ?, ?)',
        )
        .run(promo.code, Number(userId), `${promo.discount_type}:${promo.discount_value}`, nowIso);

      if (promo.discount_type === 'BONUS_DAYS') {
        const days = Math.max(1, Math.floor(promo.discount_value));
        const latest = this.getLatestSubscription(userId);
        if (latest && latest.expires_at) {
          this.extendSubscription(userId, days, null);
        } else {
          this.grantOrSetSubscription(
            userId,
            promo.applicable_plan_code || 'BRONZE',
            days,
            `PROMO-${promo.code}`,
            null,
            'PROMO_BONUS',
          );
        }
        return { ok: true, message: `Promo ${promo.code} redeemed! Added ${days} subscription day(s).` };
      }

      if (promo.discount_type === 'FREE_TRIAL') {
        const days = Math.max(1, Math.floor(promo.discount_value));
        this.grantOrSetSubscription(
          userId,
          promo.applicable_plan_code || 'BRONZE',
          days,
          `TRIAL-${promo.code}`,
          null,
          'FREE_TRIAL',
        );
        return { ok: true, message: `Trial promo ${promo.code} activated for ${days} day(s).` };
      }

      return {
        ok: true,
        message: `Promo ${promo.code} verified (${promo.discount_type}: ${promo.discount_value}). Apply it during checkout.`,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Promo failed.' };
    }
  }

  // ------------------ Referrals ------------------
  public getOrCreateReferralCode(userId: number): string {
    const existing = this.db.prepare('SELECT ref_code FROM referral_codes WHERE user_id = ?').get(Number(userId)) as
      | { ref_code: string }
      | undefined;
    if (existing) return existing.ref_code;

    const code = `REF${userId}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    this.db
      .prepare(
        'INSERT INTO referral_codes (user_id, ref_code, qualified_count, reward_days_earned, created_at) VALUES (?, ?, 0, 0, ?)',
      )
      .run(Number(userId), code, isoUtc());
    return code;
  }

  public registerReferralLink(referredUserId: number, refCode: string): { ok: boolean; message: string } {
    const clean = (refCode || '').trim().toUpperCase();
    if (!clean) return { ok: false, message: 'Referral code cannot be empty.' };

    const refRow = this.db.prepare('SELECT user_id FROM referral_codes WHERE ref_code = ?').get(clean) as
      | { user_id: number }
      | undefined;
    if (!refRow) return { ok: false, message: 'Invalid referral code.' };
    if (refRow.user_id === Number(referredUserId)) {
      return { ok: false, message: 'Self-referral is not allowed.' };
    }
    const existing = this.db.prepare('SELECT referred_by FROM referral_codes WHERE user_id = ?').get(Number(referredUserId)) as
      | { referred_by: number | null }
      | undefined;
    if (existing && existing.referred_by !== null) {
      return { ok: false, message: 'Referral already bound for this user.' };
    }

    const myCode = `REF${referredUserId}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    this.db
      .prepare(
        `INSERT INTO referral_codes (user_id, ref_code, referred_by, qualified_count, reward_days_earned, created_at)
         VALUES (?, ?, ?, 0, 0, ?)
         ON CONFLICT(user_id) DO UPDATE SET referred_by = excluded.referred_by`,
      )
      .run(Number(referredUserId), myCode, refRow.user_id, isoUtc());
    return { ok: true, message: `Referral linked to referrer ${refRow.user_id}.` };
  }

  public recordQualifyingReferralEvent(referredUserId: number): boolean {
    const reqCount = Math.max(1, Number(this.getSetting('referral_required_count', '5')));
    const rewardDays = Math.max(1, Number(this.getSetting('referral_reward_days', '3')));
    const maxDays = Math.max(0, Number(this.getSetting('referral_max_reward_days', '90')));
    const nowIso = isoUtc();

    const row = this.db.prepare('SELECT referred_by FROM referral_codes WHERE user_id = ?').get(Number(referredUserId)) as
      | { referred_by: number | null }
      | undefined;
    if (!row || !row.referred_by || row.referred_by === Number(referredUserId)) return false;

    const already = this.db
      .prepare('SELECT 1 FROM referral_rewards WHERE referred_user_id = ?')
      .get(Number(referredUserId));
    if (already) return false;

    this.db
      .prepare("INSERT INTO referral_rewards (referrer_id, referred_user_id, reward_days, status, created_at) VALUES (?, ?, 0, 'QUALIFIED', ?)")
      .run(row.referred_by, Number(referredUserId), nowIso);
    this.db.prepare('UPDATE referral_codes SET qualified_count = qualified_count + 1 WHERE user_id = ?').run(row.referred_by);

    const qRow = this.db
      .prepare('SELECT qualified_count, reward_days_earned FROM referral_codes WHERE user_id = ?')
      .get(row.referred_by) as { qualified_count: number; reward_days_earned: number };

    const shouldGrant = qRow.qualified_count % reqCount === 0 && qRow.reward_days_earned + rewardDays <= maxDays;
    if (shouldGrant) {
      this.db
        .prepare('UPDATE referral_codes SET reward_days_earned = reward_days_earned + ? WHERE user_id = ?')
        .run(rewardDays, row.referred_by);
      this.db
        .prepare("UPDATE referral_rewards SET reward_days = ?, status = 'ISSUED' WHERE referred_user_id = ?")
        .run(rewardDays, Number(referredUserId));

      const latest = this.getLatestSubscription(row.referred_by);
      if (latest && latest.expires_at) {
        this.extendSubscription(row.referred_by, rewardDays, null);
      } else {
        this.grantOrSetSubscription(row.referred_by, 'BRONZE', rewardDays, 'REF_REWARD', null, 'PROMO_BONUS');
      }
      return true;
    }
    return false;
  }

  public listReferrals(): ReferralRecord[] {
    return this.db
      .prepare('SELECT * FROM referral_codes ORDER BY qualified_count DESC, id ASC')
      .all() as unknown as ReferralRecord[];
  }

  // ------------------ Gift Subscriptions ------------------
  public grantFreeGift(actorId: number, recipientId: number, planCode: string, durationDays: number): GiftSubscription {
    this.assertOwner(actorId);
    const plan = this.getPlan(undefined, planCode);
    if (!plan) throw new ValidationError('Package not found.');
    if (!Number.isInteger(durationDays) || durationDays <= 0) {
      throw new ValidationError('Gift duration days must be positive.');
    }

    const code = `GIFT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const nowIso = isoUtc();
    const expIso = isoUtc(new Date(Date.now() + Number(this.getSetting('gift_expiry_days', '14')) * 86_400_000));

    this.db
      .prepare(
        `INSERT INTO gift_subscriptions (
          gift_code, giver_id, recipient_id, plan_id, duration_days, is_free_grant, status, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, 1, 'PENDING', ?, ?)`,
      )
      .run(code, actorId, Number(recipientId), plan.id, durationDays, expIso, nowIso);

    this.logAudit(actorId, 'GRANT_FREE_GIFT', Number(recipientId), code, null, { plan: plan.plan_code, days: durationDays }, 'SUCCESS');
    return this.db
      .prepare(
        `SELECT g.*, p.plan_code FROM gift_subscriptions g LEFT JOIN premium_plans p ON p.id = g.plan_id WHERE g.gift_code = ?`,
      )
      .get(code) as unknown as GiftSubscription;
  }

  public listGifts(): GiftSubscription[] {
    return this.db
      .prepare(
        `SELECT g.*, p.plan_code FROM gift_subscriptions g LEFT JOIN premium_plans p ON p.id = g.plan_id ORDER BY g.id DESC`,
      )
      .all() as unknown as GiftSubscription[];
  }

  public redeemGift(userId: number, giftCode: string): { ok: boolean; message: string } {
    const clean = (giftCode || '').trim().toUpperCase();
    const gift = this.db.prepare('SELECT * FROM gift_subscriptions WHERE gift_code = ?').get(clean) as
      | GiftSubscription
      | undefined;
    if (!gift) return { ok: false, message: 'Gift code not found.' };
    if (gift.status !== 'PENDING') return { ok: false, message: `Gift already ${gift.status.toLowerCase()}.` };
    if (Number(gift.recipient_id) !== Number(userId)) {
      return { ok: false, message: 'This gift belongs to a different Telegram User ID.' };
    }
    const exp = parseIsoUtc(gift.expires_at);
    if (exp && exp.getTime() <= Date.now()) {
      this.db.prepare("UPDATE gift_subscriptions SET status = 'EXPIRED' WHERE gift_code = ?").run(clean);
      return { ok: false, message: 'Gift code has expired.' };
    }

    this.db
      .prepare("UPDATE gift_subscriptions SET status = 'REDEEMED', redeemed_at = ? WHERE gift_code = ? AND status = 'PENDING'")
      .run(isoUtc(), clean);

    const plan = this.getPlan(gift.plan_id);
    if (plan) {
      this.grantOrSetSubscription(userId, plan.plan_code, gift.duration_days, clean, null, 'GIFT_REDEEMED');
    }
    return {
      ok: true,
      message: `Gift ${clean} redeemed! Activated ${gift.duration_days} day(s) of ${plan?.name ?? 'Premium'}.`,
    };
  }

  // ------------------ Free Trial ------------------
  public startFreeTrial(userId: number): { ok: boolean; message: string } {
    if (this.getSetting('trial_enabled', '1') !== '1') {
      return { ok: false, message: 'Free trials are currently disabled by the Owner.' };
    }
    const existing = this.db.prepare('SELECT 1 FROM subscription_trials WHERE user_id = ?').get(Number(userId));
    if (existing) {
      return { ok: false, message: 'You have already used your one-time free trial.' };
    }

    const trialDays = Math.max(1, Number(this.getSetting('trial_duration_days', '3')));
    const trialPlan = this.getSetting('trial_plan_code', 'BRONZE');
    const trialLimit = Math.max(1, Number(this.getSetting('trial_daily_limit', '15')));
    const nowDt = new Date();
    const nowIso = isoUtc(nowDt);
    const expIso = isoUtc(new Date(nowDt.getTime() + trialDays * 86_400_000));

    this.db
      .prepare(
        `INSERT INTO subscription_trials (user_id, plan_code, duration_days, daily_limit, starts_at, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(Number(userId), trialPlan, trialDays, trialLimit, nowIso, expIso, nowIso);

    this.grantOrSetSubscription(userId, trialPlan, trialDays, 'FREE_TRIAL', null, 'FREE_TRIAL');
    return { ok: true, message: `Free trial activated for ${trialDays} day(s) on ${trialPlan}.` };
  }

  // ------------------ Expiry Notifications ------------------
  public runExpiryNotificationPass(actorId?: number): { sentCount: number; notifications: Array<{ sub_code: string; user_id: number; stage: string; message_preview: string; sent_at: string }> } {
    if (actorId !== undefined) this.assertOwner(actorId);
    this.expireDueSubscriptions();

    const stages = this.getSetting('notify_stages', '3d,1d,1h,0d')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const nowDt = new Date();
    const nowIso = isoUtc(nowDt);

    const rows = this.db
      .prepare("SELECT sub_code, user_id, plan_snapshot_json, expires_at, status FROM premium_subscriptions WHERE expires_at IS NOT NULL AND status IN ('ACTIVE', 'EXPIRED')")
      .all() as Array<{ sub_code: string; user_id: number; plan_snapshot_json: string; expires_at: string; status: string }>;

    let sentCount = 0;
    for (const r of rows) {
      const expDt = parseIsoUtc(r.expires_at);
      if (!expDt) continue;
      const remSec = (expDt.getTime() - nowDt.getTime()) / 1000;
      const snap = JSON.parse(r.plan_snapshot_json || '{}') as PlanSnapshot;
      const planName = snap.name || snap.plan_code || 'Plan';

      let triggeredStage: string | null = null;
      if (r.status === 'EXPIRED' && stages.includes('0d')) {
        triggeredStage = '0d';
      } else if (r.status === 'ACTIVE') {
        if (stages.includes('1h') && remSec > 0 && remSec <= 3600) triggeredStage = '1h';
        else if (stages.includes('1d') && remSec > 0 && remSec <= 86400) triggeredStage = '1d';
        else if (stages.includes('3d') && remSec > 0 && remSec <= 259200) triggeredStage = '3d';
      }

      if (!triggeredStage) continue;

      const exists = this.db
        .prepare('SELECT 1 FROM subscription_notifications WHERE sub_code = ? AND stage = ?')
        .get(r.sub_code, triggeredStage);
      if (exists) continue;

      const preview =
        triggeredStage === '0d'
          ? `Expired: ${planName} subscription ended.`
          : `Reminder (${triggeredStage}): ${planName} expires on ${r.expires_at.slice(0, 10)}.`;

      this.db
        .prepare('INSERT OR IGNORE INTO subscription_notifications (sub_code, user_id, stage, message_preview, sent_at) VALUES (?, ?, ?, ?, ?)')
        .run(r.sub_code, r.user_id, triggeredStage, preview, nowIso);
      sentCount += 1;
    }

    if (actorId !== undefined) {
      this.logAudit(actorId, 'RUN_EXPIRY_PASS', null, null, null, { sentCount }, 'SUCCESS');
    }

    const notifications = this.db
      .prepare('SELECT sub_code, user_id, stage, message_preview, sent_at FROM subscription_notifications ORDER BY id DESC LIMIT 25')
      .all() as Array<{ sub_code: string; user_id: number; stage: string; message_preview: string; sent_at: string }>;

    return { sentCount, notifications };
  }

  public listNotifications(): Array<{ sub_code: string; user_id: number; stage: string; message_preview: string; sent_at: string }> {
    return this.db
      .prepare('SELECT sub_code, user_id, stage, message_preview, sent_at FROM subscription_notifications ORDER BY id DESC LIMIT 25')
      .all() as Array<{ sub_code: string; user_id: number; stage: string; message_preview: string; sent_at: string }>;
  }

  // ------------------ Member History & Card ------------------
  public getMembershipCard(userId: number): MembershipCard {
    const tzName = this.getSetting('timezone', 'Asia/Dhaka');
    const eff = this.getEffectiveDailyLimit(userId);
    const used = this.getUsedToday(userId);
    const rem = Math.max(0, eff.dailyLimit - used);
    const pct = eff.dailyLimit > 0 ? Number(((used / eff.dailyLimit) * 100).toFixed(1)) : 0;

    const sub = this.getActiveSubscription(userId) ?? this.getLatestSubscription(userId);
    let remDays: number | null = null;
    if (sub?.expires_at) {
      const exp = parseIsoUtc(sub.expires_at);
      if (exp) {
        remDays = Math.max(0, Math.floor((exp.getTime() - Date.now()) / 86_400_000));
      }
    }

    const refCode = this.getOrCreateReferralCode(userId);
    const refRow = this.db
      .prepare('SELECT qualified_count, reward_days_earned FROM referral_codes WHERE user_id = ?')
      .get(Number(userId)) as { qualified_count: number; reward_days_earned: number } | undefined;
    const trialUsed = Boolean(this.db.prepare('SELECT 1 FROM subscription_trials WHERE user_id = ?').get(Number(userId)));

    return {
      user_id: Number(userId),
      plan_code: eff.planCode,
      plan_name: eff.planName,
      status: eff.status,
      start_at: sub?.start_at ?? null,
      expires_at: sub?.expires_at ?? null,
      remaining_days: remDays,
      daily_limit: eff.dailyLimit,
      used_today: used,
      remaining_today: rem,
      usage_percent: pct,
      timezone: tzName,
      referral_code: refCode,
      qualified_referrals: refRow?.qualified_count ?? 0,
      reward_days_earned: refRow?.reward_days_earned ?? 0,
      trial_used: trialUsed,
    };
  }

  public getUserUsageHistory(userId: number, limit = 20): UsageEntry[] {
    return this.db
      .prepare('SELECT * FROM subscription_usage WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .all(Number(userId), limit) as unknown as UsageEntry[];
  }

  public getUserSubscriptionHistory(userId: number, limit = 20): SubscriptionHistoryEntry[] {
    return this.db
      .prepare('SELECT * FROM subscription_history WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .all(Number(userId), limit) as unknown as SubscriptionHistoryEntry[];
  }

  // ------------------ Analytics, Export & Backup ------------------
  public getAnalytics(days = 30): AnalyticsSummary {
    this.expireDueSubscriptions();
    this.expireStalePaymentSessions();
    const nowDt = new Date();
    const cutoffIso = isoUtc(new Date(nowDt.getTime() - days * 86_400_000));
    const todayPrefix = getDayKeyInTimezone(this.getSetting('timezone', 'Asia/Dhaka'), nowDt);

    const regUsers = (this.db.prepare('SELECT COUNT(*) AS c FROM bot_members').get() as { c: number }).c;
    const activeSubs = (this.db.prepare("SELECT COUNT(*) AS c FROM premium_subscriptions WHERE status = 'ACTIVE'").get() as { c: number }).c;
    const expiredSubs = (this.db.prepare("SELECT COUNT(*) AS c FROM premium_subscriptions WHERE status = 'EXPIRED'").get() as { c: number }).c;
    const pendingPay = (this.db.prepare("SELECT COUNT(*) AS c FROM premium_payments WHERE status = 'PENDING'").get() as { c: number }).c;
    const succPay = (this.db.prepare("SELECT COUNT(*) AS c FROM premium_payments WHERE status IN ('PAID', 'APPROVED')").get() as { c: number }).c;
    const failPay = (this.db.prepare("SELECT COUNT(*) AS c FROM premium_payments WHERE status IN ('REJECTED', 'FAILED', 'CANCELLED', 'EXPIRED')").get() as { c: number }).c;

    const revRow = this.db
      .prepare(
        "SELECT COALESCE(SUM(amount_gross), 0) AS g, COALESCE(SUM(amount_net), 0) AS n FROM premium_payments WHERE status IN ('PAID', 'APPROVED') AND created_at >= ?",
      )
      .get(cutoffIso) as { g: number; n: number };

    const dailyRow = this.db
      .prepare("SELECT COALESCE(SUM(amount_net), 0) AS d FROM premium_payments WHERE status IN ('PAID', 'APPROVED') AND created_at LIKE ?")
      .get(`${todayPrefix}%`) as { d: number };

    const popRow = this.db
      .prepare(
        `SELECT p.plan_code, COUNT(*) AS cnt
         FROM premium_payments pay JOIN premium_plans p ON pay.plan_id = p.id
         WHERE pay.status IN ('PAID', 'APPROVED')
         GROUP BY p.plan_code ORDER BY cnt DESC LIMIT 1`,
      )
      .get() as { plan_code: string; cnt: number } | undefined;

    const trialsTotal = (this.db.prepare('SELECT COUNT(*) AS c FROM subscription_trials').get() as { c: number }).c;
    const paidFromTrials = (this.db.prepare(
      "SELECT COUNT(DISTINCT user_id) AS c FROM premium_payments WHERE status IN ('PAID', 'APPROVED') AND user_id IN (SELECT user_id FROM subscription_trials)",
    ).get() as { c: number }).c;

    const plans = this.listPlans(false);
    const planBreakdown = plans.map((p) => {
      const act = (this.db.prepare("SELECT COUNT(*) AS c FROM premium_subscriptions WHERE plan_id = ? AND status = 'ACTIVE'").get(p.id) as { c: number }).c;
      const rev = (this.db.prepare("SELECT COALESCE(SUM(amount_net), 0) AS r FROM premium_payments WHERE plan_id = ? AND status IN ('PAID', 'APPROVED')").get(p.id) as { r: number }).r;
      return { plan_code: p.plan_code, active_count: act, revenue: Number(rev.toFixed(2)) };
    });

    return {
      total_registered_users: regUsers,
      active_subscriptions: activeSubs,
      expired_subscriptions: expiredSubs,
      pending_payments: pendingPay,
      successful_payments: succPay,
      failed_payments: failPay,
      gross_revenue: Number(revRow.g.toFixed(2)),
      net_revenue: Number(revRow.n.toFixed(2)),
      daily_net_revenue: Number(dailyRow.d.toFixed(2)),
      most_popular_package: popRow?.plan_code ?? 'N/A',
      trial_conversion_rate: trialsTotal > 0 ? Number(((paidFromTrials / trialsTotal) * 100).toFixed(1)) : 0,
      plan_breakdown: planBreakdown,
    };
  }

  public getPaymentAnalytics(): PaymentAnalyticsReport {
    this.expireStalePaymentSessions();
    const nowDt = new Date();
    const todayPrefix = getDayKeyInTimezone(this.getSetting('timezone', 'Asia/Dhaka'), nowDt);
    const monthPrefix = todayPrefix.slice(0, 7);

    const autoRev = (
      this.db
        .prepare("SELECT COALESCE(SUM(amount_net), 0) AS v FROM premium_payments WHERE payment_mode = 'AUTOMATIC' AND status IN ('PAID', 'APPROVED')")
        .get() as { v: number }
    ).v;
    const manualRev = (
      this.db
        .prepare("SELECT COALESCE(SUM(amount_net), 0) AS v FROM premium_payments WHERE payment_mode = 'MANUAL' AND status IN ('PAID', 'APPROVED')")
        .get() as { v: number }
    ).v;
    const refundedAmt = (
      this.db
        .prepare("SELECT COALESCE(SUM(amount_net), 0) AS v FROM premium_payments WHERE status = 'REFUNDED'")
        .get() as { v: number }
    ).v;
    const totalGross = (
      this.db
        .prepare("SELECT COALESCE(SUM(amount_gross), 0) AS v FROM premium_payments WHERE status IN ('PAID', 'APPROVED', 'REFUNDED')")
        .get() as { v: number }
    ).v;
    const dailyRev = (
      this.db
        .prepare("SELECT COALESCE(SUM(amount_net), 0) AS v FROM premium_payments WHERE status IN ('PAID', 'APPROVED') AND created_at LIKE ?")
        .get(`${todayPrefix}%`) as { v: number }
    ).v;
    const monthlyRev = (
      this.db
        .prepare("SELECT COALESCE(SUM(amount_net), 0) AS v FROM premium_payments WHERE status IN ('PAID', 'APPROVED') AND created_at LIKE ?")
        .get(`${monthPrefix}%`) as { v: number }
    ).v;

    const pendingManualCount = (
      this.db.prepare("SELECT COUNT(*) AS c FROM premium_payments WHERE payment_mode = 'MANUAL' AND status = 'PENDING'").get() as { c: number }
    ).c;
    const successfulCount = (
      this.db.prepare("SELECT COUNT(*) AS c FROM premium_payments WHERE status IN ('PAID', 'APPROVED')").get() as { c: number }
    ).c;
    const failedCount = (
      this.db.prepare("SELECT COUNT(*) AS c FROM premium_payments WHERE status IN ('FAILED', 'REJECTED', 'CANCELLED', 'EXPIRED')").get() as { c: number }
    ).c;
    const refundedCount = (
      this.db.prepare("SELECT COUNT(*) AS c FROM premium_payments WHERE status = 'REFUNDED'").get() as { c: number }
    ).c;

    const gwRows = this.db
      .prepare(
        `SELECT
          COALESCE(gateway_code, method_type) AS gateway_code,
          payment_mode,
          SUM(CASE WHEN status IN ('PAID', 'APPROVED') THEN 1 ELSE 0 END) AS transactions,
          COALESCE(SUM(CASE WHEN status IN ('PAID', 'APPROVED', 'REFUNDED') THEN amount_gross ELSE 0 END), 0) AS gross_revenue,
          COALESCE(SUM(CASE WHEN status = 'REFUNDED' THEN amount_net ELSE 0 END), 0) AS refunded_amount,
          COALESCE(SUM(CASE WHEN status IN ('PAID', 'APPROVED') THEN amount_net ELSE 0 END), 0) AS net_revenue
         FROM premium_payments
         GROUP BY COALESCE(gateway_code, method_type), payment_mode
         ORDER BY net_revenue DESC`,
      )
      .all() as Array<{
      gateway_code: string;
      payment_mode: PaymentMode;
      transactions: number;
      gross_revenue: number;
      refunded_amount: number;
      net_revenue: number;
    }>;

    const pkgRows = this.db
      .prepare(
        `SELECT
          pl.plan_code,
          SUM(CASE WHEN p.status IN ('PAID', 'APPROVED') THEN 1 ELSE 0 END) AS transactions,
          COALESCE(SUM(CASE WHEN p.status IN ('PAID', 'APPROVED') THEN p.amount_net ELSE 0 END), 0) AS net_revenue
         FROM premium_payments p
         JOIN premium_plans pl ON pl.id = p.plan_id
         GROUP BY pl.plan_code
         ORDER BY net_revenue DESC`,
      )
      .all() as Array<{ plan_code: string; transactions: number; net_revenue: number }>;

    const totalVerified = Number((autoRev + manualRev).toFixed(2));
    return {
      automatic_revenue: Number(autoRev.toFixed(2)),
      manual_revenue: Number(manualRev.toFixed(2)),
      gross_revenue: Number(totalGross.toFixed(2)),
      refunded_amount: Number(refundedAmt.toFixed(2)),
      net_revenue: Number(Math.max(0, totalVerified - refundedAmt).toFixed(2)),
      daily_revenue: Number(dailyRev.toFixed(2)),
      monthly_revenue: Number(monthlyRev.toFixed(2)),
      total_verified_revenue: totalVerified,
      pending_manual_count: pendingManualCount,
      successful_count: successfulCount,
      failed_count: failedCount,
      refunded_count: refundedCount,
      gateway_breakdown: gwRows.map((g) => ({
        gateway_code: g.gateway_code,
        payment_mode: g.payment_mode,
        transactions: Number(g.transactions),
        gross_revenue: Number(g.gross_revenue.toFixed(2)),
        refunded_amount: Number(g.refunded_amount.toFixed(2)),
        net_revenue: Number(g.net_revenue.toFixed(2)),
      })),
      package_breakdown: pkgRows.map((p) => ({
        plan_code: p.plan_code,
        transactions: Number(p.transactions),
        net_revenue: Number(p.net_revenue.toFixed(2)),
      })),
    };
  }

  public exportPaymentsCsv(actorId: number): string {
    this.assertOwner(actorId);
    const rows = this.db
      .prepare(
        'SELECT payment_code, user_id, purpose, payment_mode, gateway_code, amount_gross, discount_amount, amount_net, currency, status, tx_reference, created_at FROM premium_payments ORDER BY id DESC',
      )
      .all() as Array<Record<string, unknown>>;

    const header = 'Payment Code,User ID,Purpose,Mode,Method/Gateway,Gross,Discount,Net,Currency,Status,Tx Ref,Created UTC';
    const lines = rows.map((r) =>
      [
        r.payment_code,
        r.user_id,
        r.purpose,
        r.payment_mode,
        r.gateway_code,
        r.amount_gross,
        r.discount_amount,
        r.amount_net,
        r.currency,
        r.status,
        `"${String(r.tx_reference ?? '').replace(/"/g, '""')}"`,
        r.created_at,
      ].join(','),
    );
    this.logAudit(actorId, 'EXPORT_CSV', null, 'premium_payments.csv', null, `${rows.length} rows`, 'SUCCESS');
    return [header, ...lines].join('\n');
  }

  public createBackup(actorId: number): { filename: string; path: string; bytes: Buffer } {
    this.assertOwner(actorId);
    if (this.dbPath === ':memory:') {
      throw new ValidationError('Cannot export file backup from an in-memory database.');
    }
    fs.mkdirSync(this.backupDir, { recursive: true });
    const stamp = isoUtc().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `backup_${stamp}_${path.basename(this.dbPath)}`;
    const dest = path.join(this.backupDir, filename);
    this.db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}';`);
    const bytes = fs.readFileSync(dest);
    this.logAudit(actorId, 'BACKUP_DB', null, filename, null, `${bytes.length} bytes`, 'SUCCESS');
    return { filename, path: dest, bytes };
  }
}
