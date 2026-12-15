import csv
import hashlib
import hmac
import io
import json
import logging
import os
import secrets
import shutil
import sqlite3
import threading
import uuid
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import telebot
from telebot import types

logger = logging.getLogger(__name__)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_utc(dt: datetime | None = None) -> str:
    target = dt or utc_now()
    if target.tzinfo is None:
        target = target.replace(tzinfo=timezone.utc)
    return target.astimezone(timezone.utc).isoformat()


def parse_iso_utc(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value)
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def safe_zone(tz_name: str) -> ZoneInfo:
    try:
        return ZoneInfo((tz_name or "UTC").strip())
    except ZoneInfoNotFoundError:
        return ZoneInfo("UTC")


def format_in_tz(iso_str: str | None, tz_name: str = "Asia/Dhaka") -> str:
    dt = parse_iso_utc(iso_str)
    if not dt:
        return "Unlimited / N/A"
    return dt.astimezone(safe_zone(tz_name)).strftime("%Y-%m-%d %H:%M:%S %Z")


def current_day_key(tz_name: str = "Asia/Dhaka") -> str:
    return utc_now().astimezone(safe_zone(tz_name)).strftime("%Y-%m-%d")


PREMIUM_TEXTS = {
    "en": {
        "owner_denied": "🚫 Access denied. Only the Bot Owner can access Premium Management.",
        "member_menu_btn": "💎 My Membership",
        "owner_prem_btn": "👑 Premium Management",
        "quota_exceeded": (
            "⚠️ DAILY LIMIT REACHED\n\n"
            "Your current plan: {plan_name}\n"
            "Daily limit: {daily_limit}\n"
            "Used today: {used_today}\n"
            "Remaining: {remaining}\n\n"
            "Upgrade your plan or wait for daily reset to continue."
        ),
        "no_active_sub": "⚠️ Your subscription is currently {status}. Please renew or choose a plan.",
        "expiry_3d": "⏳ Reminder: Your {plan_name} subscription will expire in 3 days ({expiry}).",
        "expiry_1d": "⏳ Reminder: Your {plan_name} subscription will expire in 24 hours ({expiry}).",
        "expiry_1h": "⚠️ Urgent: Your {plan_name} subscription will expire in 1 hour ({expiry}).",
        "expiry_now": "❌ Your {plan_name} subscription has expired ({expiry}). Renew to continue.",
    },
    "bn": {
        "owner_denied": "🚫 অ্যাক্সেস অস্বীকৃত। শুধুমাত্র Bot Owner প্রিমিয়াম ম্যানেজমেন্ট ব্যবহার করতে পারবেন।",
        "member_menu_btn": "💎 আমার মেম্বারশিপ",
        "owner_prem_btn": "👑 Premium Management",
        "quota_exceeded": (
            "⚠️ দৈনিক সীমা শেষ (DAILY LIMIT REACHED)\n\n"
            "আপনার বর্তমান প্ল্যান: {plan_name}\n"
            "দৈনিক লিমিট: {daily_limit}\n"
            "আজ ব্যবহৃত: {used_today}\n"
            "বাকি আছে: {remaining}\n\n"
            "চালিয়ে যেতে প্ল্যান আপগ্রেড করুন অথবা রিসেটের জন্য অপেক্ষা করুন।"
        ),
        "no_active_sub": "⚠️ আপনার সাবস্ক্রিপশন বর্তমানে {status} অবস্থায় আছে। রিনিউ করুন বা প্ল্যান নির্বাচন করুন।",
        "expiry_3d": "⏳ রিমাইন্ডার: আপনার {plan_name} সাবস্ক্রিপশন ৩ দিন পর শেষ হবে ({expiry})।",
        "expiry_1d": "⏳ রিমাইন্ডার: আপনার {plan_name} সাবস্ক্রিপশন ২৪ ঘণ্টার মধ্যে শেষ হবে ({expiry})।",
        "expiry_1h": "⚠️ জরুরি: আপনার {plan_name} সাবস্ক্রিপশন ১ ঘণ্টা পর শেষ হবে ({expiry})।",
        "expiry_now": "❌ আপনার {plan_name} সাবস্ক্রিপশনের মেয়াদ শেষ হয়েছে ({expiry})।",
    },
    "ar": {
        "owner_denied": "🚫 تم رفض الوصول. إدارة الباقات مخصصة لمالك البوت فقط.",
        "member_menu_btn": "💎 عضويتي",
        "owner_prem_btn": "👑 Premium Management",
        "quota_exceeded": (
            "⚠️ تم الوصول للحد اليومي\n\n"
            "الباقة الحالية: {plan_name}\n"
            "الحد اليومي: {daily_limit}\n"
            "المستخدم اليوم: {used_today}\n"
            "المتبقي: {remaining}\n\n"
            "قم بالترقية للمتابعة."
        ),
        "no_active_sub": "⚠️ اشتراكك حالياً في حالة {status}. يرجى التجديد أو اختيار باقة.",
        "expiry_3d": "⏳ تذكير: سينتهي اشتراك {plan_name} خلال 3 أيام ({expiry}).",
        "expiry_1d": "⏳ تذكير: سينتهي اشتراك {plan_name} خلال 24 ساعة ({expiry}).",
        "expiry_1h": "⚠️ تنبيه: سينتهي اشتراك {plan_name} خلال ساعة واحدة ({expiry}).",
        "expiry_now": "❌ انتهى اشتراك {plan_name} ({expiry}). يرجى التجديد.",
    },
    "ur": {
        "owner_denied": "🚫 رسائی مسترد۔ پریمیم مینجمنٹ صرف بوٹ کے مالک کے لیے ہے۔",
        "member_menu_btn": "💎 میری رکنیت",
        "owner_prem_btn": "👑 Premium Management",
        "quota_exceeded": (
            "⚠️ یومیہ حد مکمل ہو گئی\n\n"
            "موجودہ پلان: {plan_name}\n"
            "یومیہ حد: {daily_limit}\n"
            "آج استعمال شدہ: {used_today}\n"
            "باقی: {remaining}\n\n"
            "جاری رکھنے کے لیے پلان اپ گریڈ کریں۔"
        ),
        "no_active_sub": "⚠️ آپ کی سبسکرپشن اس وقت {status} حالت میں ہے۔ براہ کرم تجدید کریں۔",
        "expiry_3d": "⏳ یاد دہانی: آپ کی {plan_name} سبسکرپشن 3 دن میں ختم ہو جائے گی ({expiry})۔",
        "expiry_1d": "⏳ یاد دہانی: آپ کی {plan_name} سبسکرپشن 24 گھنٹے میں ختم ہو جائے گی ({expiry})۔",
        "expiry_1h": "⚠️ تنبیہ: آپ کی {plan_name} سبسکرپشن 1 گھنٹے میں ختم ہو جائے گی ({expiry})۔",
        "expiry_now": "❌ آپ کی {plan_name} سبسکرپشن کی مدت ختم ہو گئی ہے ({expiry})۔",
    },
}


class PaymentGatewayInterface:
    """Extensible interface for automatic payment gateways with HMAC signature verification."""

    def __init__(self, code: str, display_name: str, webhook_secret_env: str):
        self.code = code
        self.display_name = display_name
        self.webhook_secret_env = webhook_secret_env

    def create_session(self, payment_code: str, user_id: int, amount: float, currency: str) -> dict:
        api_key = os.environ.get(f"{self.code.upper()}_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError(
                f"Gateway '{self.code}' is not configured with live API credentials ({self.code.upper()}_API_KEY)."
            )
        return {
            "session_id": f"sess_{uuid.uuid4().hex[:12]}",
            "payment_code": payment_code,
            "user_id": user_id,
            "amount": round(float(amount), 2),
            "currency": currency,
            "status": "PENDING",
        }

    def verify_signature(self, payload_bytes: bytes, signature_header: str) -> bool:
        secret = os.environ.get(self.webhook_secret_env, "").strip()
        if not secret or not signature_header:
            return False
        expected = hmac.new(secret.encode("utf-8"), payload_bytes, hashlib.sha256).hexdigest()
        provided = signature_header.removeprefix("sha256=").strip()
        return hmac.compare_digest(expected, provided)


class PremiumManager:
    def __init__(
        self,
        bot: telebot.TeleBot,
        db_path: str,
        owner_ids: set[int] | list[int] | tuple[int, ...],
        lang_getter=None,
        member_details_loader=None,
        members_loader=None,
        main_admin_panel_opener=None,
        support_panel_opener=None,
        backup_dir: str = "backups",
    ):
        self.bot = bot
        self.db_path = db_path
        env_owners = os.environ.get("BOT_OWNER_IDS", "").strip()
        if env_owners:
            parsed = {int(x.strip()) for x in env_owners.split(",") if x.strip().isdigit()}
            self.owner_ids = parsed if parsed else {int(u) for u in owner_ids}
        else:
            self.owner_ids = {int(u) for u in owner_ids}

        self.lang_getter = lang_getter or (lambda _uid: "en")
        self.member_details_loader = member_details_loader or (lambda: {})
        self.members_loader = members_loader or (lambda: set())
        self.main_admin_panel_opener = main_admin_panel_opener
        self.support_panel_opener = support_panel_opener
        self.backup_dir = backup_dir

        self._db_lock = threading.RLock()
        self._owner_flows: dict[int, dict] = {}
        self._user_flows: dict[int, dict] = {}
        self._gateways: dict[str, PaymentGatewayInterface] = {}
        self._stop_event = threading.Event()
        self._notifier_thread: threading.Thread | None = None

        self.init_database()
        self.seed_defaults()
        self.register_gateway(
            PaymentGatewayInterface("STRIPE", "Stripe (Webhook Verified)", "STRIPE_WEBHOOK_SECRET")
        )

    # ------------------ 1. Strict Owner Authorization ------------------
    def is_bot_owner(self, user_id: int | None) -> bool:
        """Strictly True ONLY for configured Bot Owner IDs. Never uses is_admin()."""
        if user_id is None:
            return False
        try:
            return int(user_id) in self.owner_ids
        except (TypeError, ValueError):
            return False

    def _p_tr(self, user_id: int, key: str, **kwargs) -> str:
        lang = self.lang_getter(user_id)
        if lang not in PREMIUM_TEXTS:
            lang = "en"
        tpl = PREMIUM_TEXTS[lang].get(key, PREMIUM_TEXTS["en"][key])
        return tpl.format(**kwargs) if kwargs else tpl

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=30, isolation_level=None)
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA busy_timeout = 30000;")
        return conn

    def register_gateway(self, gateway: PaymentGatewayInterface) -> None:
        self._gateways[gateway.code.upper()] = gateway

    # ------------------ 17. Database Schema & Migration ------------------
    def init_database(self) -> None:
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS schema_migrations (
                        version INTEGER PRIMARY KEY,
                        applied_at TEXT NOT NULL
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
                        status TEXT NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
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
                        status TEXT NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('ACTIVE', 'EXPIRED', 'CANCELLED', 'SUSPENDED', 'PENDING', 'PAUSED')),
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
                        plan_id INTEGER NOT NULL REFERENCES premium_plans(id),
                        purpose TEXT NOT NULL DEFAULT 'SUBSCRIBE',
                        method_type TEXT NOT NULL DEFAULT 'MANUAL',
                        gateway_code TEXT,
                        amount_gross REAL NOT NULL,
                        discount_amount REAL NOT NULL DEFAULT 0.0,
                        amount_net REAL NOT NULL,
                        currency TEXT NOT NULL DEFAULT 'USD',
                        tx_reference TEXT,
                        proof_text TEXT NOT NULL DEFAULT '',
                        status TEXT NOT NULL DEFAULT 'PENDING'
                            CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'FAILED', 'TIMEOUT', 'REFUNDED')),
                        promo_code TEXT,
                        gift_code TEXT,
                        reviewed_by INTEGER,
                        reviewed_at TEXT,
                        review_note TEXT NOT NULL DEFAULT '',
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
                        display_name TEXT NOT NULL,
                        is_enabled INTEGER NOT NULL DEFAULT 0,
                        instructions TEXT NOT NULL DEFAULT '',
                        config_json TEXT NOT NULL DEFAULT '{}',
                        updated_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS promo_codes (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        code TEXT NOT NULL UNIQUE,
                        discount_type TEXT NOT NULL
                            CHECK (discount_type IN ('PERCENT', 'FIXED', 'BONUS_DAYS', 'FREE_TRIAL')),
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
                        status TEXT NOT NULL DEFAULT 'PENDING'
                            CHECK (status IN ('PENDING', 'REDEEMED', 'EXPIRED', 'CANCELLED')),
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
                    """
                )
                row = conn.execute("SELECT COALESCE(MAX(version), 0) FROM schema_migrations").fetchone()
                if (row[0] if row else 0) < 1:
                    conn.execute(
                        "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)",
                        (iso_utc(),),
                    )
                conn.commit()

    def seed_defaults(self) -> None:
        now = iso_utc()
        default_settings = {
            "timezone": "Asia/Dhaka",
            "billing_point": "on_otp_verified",  # "on_otp_verified" or "on_phone_submit"
            "default_currency": "USD",
            "allow_downgrade": "1",
            "proration_enabled": "1",
            "referral_required_count": "5",
            "referral_reward_days": "3",
            "referral_max_reward_days": "90",
            "trial_enabled": "1",
            "trial_plan_code": "BRONZE",
            "trial_duration_days": "3",
            "trial_daily_limit": "15",
            "gift_default_days": "30",
            "gift_expiry_days": "14",
            "notify_stages": "3d,1d,1h,0d",
            "manual_payment_methods": "bKash,Nagad,Binance Pay,USDT TRC20",
            "manual_payment_instructions": (
                "Send exact package amount to Owner wallet/account and submit Transaction ID + proof."
            ),
        }
        default_plans = [
            ("FREE", "FREE", "Starter free plan", 0.0, "USD", None, 2, None, 10, 1, ["2 ops/day", "Basic access"], "Standard", 0, 0, "ACTIVE"),
            ("BRONZE", "BRONZE", "7-day Bronze plan", 5.0, "USD", 7, 20, None, 20, 2, ["20 ops/day", "7 days validity"], "Standard", 1, 1, "ACTIVE"),
            ("GOLD", "GOLD", "30-day Gold plan", 12.0, "USD", 30, 100, None, 30, 3, ["100 ops/day", "30 days validity", "Priority"], "Priority", 1, 1, "ACTIVE"),
            ("DIAMOND", "DIAMOND", "90-day Diamond plan", 25.0, "USD", 90, 300, None, 40, 5, ["300 ops/day", "90 days validity", "VIP support"], "VIP", 0, 1, "ACTIVE"),
        ]
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                for k, v in default_settings.items():
                    conn.execute(
                        "INSERT OR IGNORE INTO subscription_settings (key, value, updated_at) VALUES (?, ?, ?)",
                        (k, v, now),
                    )
                for p in default_plans:
                    code, name, desc, price, curr, dur, d_lim, t_lim, prio, devs, feats, sup, trial_ok, renew_ok, st = p
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO premium_plans (
                            plan_code, name, description, price, currency, duration_days,
                            daily_limit, total_limit, priority, max_devices, features_json,
                            support_level, trial_eligible, auto_renew_available, status,
                            created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (code, name, desc, price, curr, dur, d_lim, t_lim, prio, devs, json.dumps(feats), sup, trial_ok, renew_ok, st, now, now),
                    )
                conn.execute(
                    """
                    INSERT OR IGNORE INTO payment_gateways (
                        gateway_code, display_name, is_enabled, instructions, config_json, updated_at
                    ) VALUES (?, ?, 0, ?, '{}', ?)
                    """,
                    (
                        "STRIPE",
                        "Stripe Auto Checkout (Requires API Keys)",
                        "Automatic checkout requires STRIPE_API_KEY and STRIPE_WEBHOOK_SECRET in environment.",
                        now,
                    ),
                )
                conn.commit()

    # ------------------ Settings & Audit ------------------
    def get_setting(self, key: str, default: str = "") -> str:
        with self._connect() as conn:
            row = conn.execute("SELECT value FROM subscription_settings WHERE key = ?", (key,)).fetchone()
        return row[0] if row else default

    def set_setting(self, key: str, value: str, actor_id: int) -> None:
        if not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can update subscription settings.")
        now = iso_utc()
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                old_row = conn.execute("SELECT value FROM subscription_settings WHERE key = ?", (key,)).fetchone()
                old_val = old_row[0] if old_row else None
                conn.execute(
                    """
                    INSERT INTO subscription_settings (key, value, updated_at) VALUES (?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                    """,
                    (key, str(value), now),
                )
                self._log_audit_tx(conn, actor_id, "UPDATE_SETTING", None, key, old_val, str(value), "SUCCESS", now)
                conn.commit()

    def _log_audit_tx(
        self,
        conn: sqlite3.Connection,
        actor_id: int,
        action_type: str,
        target_user_id: int | None,
        related_ref: str | None,
        old_value,
        new_value,
        result: str,
        created_at: str | None = None,
    ) -> None:
        conn.execute(
            """
            INSERT INTO subscription_audit_logs (
                actor_id, action_type, target_user_id, related_ref,
                old_value, new_value, result, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                actor_id,
                action_type,
                target_user_id,
                related_ref,
                json.dumps(old_value, default=str) if old_value is not None and not isinstance(old_value, str) else old_value,
                json.dumps(new_value, default=str) if new_value is not None and not isinstance(new_value, str) else new_value,
                result,
                created_at or iso_utc(),
            ),
        )

    def log_audit(self, actor_id: int, action_type: str, target_user_id: int | None, related_ref: str | None, old_value, new_value, result: str) -> None:
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                self._log_audit_tx(conn, actor_id, action_type, target_user_id, related_ref, old_value, new_value, result)
                conn.commit()

    # ------------------ 4. Package Management ------------------
    def list_plans(self, include_inactive: bool = False) -> list[dict]:
        query = "SELECT * FROM premium_plans"
        if not include_inactive:
            query += " WHERE status = 'ACTIVE'"
        query += " ORDER BY priority ASC, id ASC"
        with self._connect() as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query).fetchall()
        plans = []
        for r in rows:
            d = dict(r)
            try:
                d["features"] = json.loads(d.get("features_json") or "[]")
            except json.JSONDecodeError:
                d["features"] = []
            plans.append(d)
        return plans

    def get_plan(self, plan_id: int | None = None, plan_code: str | None = None) -> dict | None:
        with self._connect() as conn:
            conn.row_factory = sqlite3.Row
            if plan_id is not None:
                row = conn.execute("SELECT * FROM premium_plans WHERE id = ?", (int(plan_id),)).fetchone()
            elif plan_code:
                row = conn.execute("SELECT * FROM premium_plans WHERE plan_code = ?", (plan_code.upper().strip(),)).fetchone()
            else:
                return None
        if not row:
            return None
        d = dict(row)
        try:
            d["features"] = json.loads(d.get("features_json") or "[]")
        except json.JSONDecodeError:
            d["features"] = []
        return d

    def create_plan(
        self,
        actor_id: int,
        name: str,
        price: float,
        currency: str,
        duration_days: int | None,
        daily_limit: int,
        priority: int = 25,
        description: str = "",
        features: list[str] | None = None,
        max_devices: int = 1,
        support_level: str = "Standard",
    ) -> dict:
        if not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can create packages.")
        base = "".join(ch if ch.isalnum() else "_" for ch in name.strip().upper()).strip("_") or "PLAN"
        plan_code = f"{base}_{secrets.token_hex(2).upper()}" if self.get_plan(plan_code=base) else base
        now = iso_utc()
        feat_list = features or []

        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                cur = conn.execute(
                    """
                    INSERT INTO premium_plans (
                        plan_code, name, description, price, currency, duration_days,
                        daily_limit, total_limit, priority, max_devices, features_json,
                        support_level, trial_eligible, auto_renew_available, status,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 1, 1, 'ACTIVE', ?, ?)
                    """,
                    (
                        plan_code,
                        name.strip(),
                        description.strip(),
                        float(price),
                        currency.strip().upper(),
                        int(duration_days) if duration_days is not None else None,
                        int(daily_limit),
                        int(priority),
                        int(max_devices),
                        json.dumps(feat_list),
                        support_level,
                        now,
                        now,
                    ),
                )
                new_id = cur.lastrowid
                self._log_audit_tx(
                    conn, actor_id, "CREATE_PLAN", None, plan_code, None,
                    {"id": new_id, "price": price, "duration_days": duration_days, "daily_limit": daily_limit},
                    "SUCCESS", now,
                )
                conn.commit()
        return self.get_plan(plan_id=new_id)

    def update_plan(self, actor_id: int, plan_id: int, updates: dict) -> dict:
        if not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can update packages.")
        existing = self.get_plan(plan_id=plan_id)
        if not existing:
            raise ValueError("Package not found.")

        allowed = {
            "name", "description", "price", "currency", "duration_days",
            "daily_limit", "priority", "max_devices", "support_level", "status", "features",
        }
        clauses = []
        params = []
        for k, v in updates.items():
            if k not in allowed:
                continue
            if k == "features":
                clauses.append("features_json = ?")
                params.append(json.dumps(v if isinstance(v, list) else [str(v)]))
            else:
                clauses.append(f"{k} = ?")
                params.append(v)

        if not clauses:
            return existing

        now = iso_utc()
        clauses.append("updated_at = ?")
        params.append(now)
        params.append(int(plan_id))

        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                conn.execute(f"UPDATE premium_plans SET {', '.join(clauses)} WHERE id = ?", params)
                self._log_audit_tx(conn, actor_id, "UPDATE_PLAN", None, existing["plan_code"], existing, updates, "SUCCESS", now)
                conn.commit()
        return self.get_plan(plan_id=plan_id)

    def duplicate_plan(self, actor_id: int, plan_id: int) -> dict:
        if not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can duplicate packages.")
        src = self.get_plan(plan_id=plan_id)
        if not src:
            raise ValueError("Package not found.")
        return self.create_plan(
            actor_id=actor_id,
            name=f"{src['name']}_COPY",
            price=src["price"],
            currency=src["currency"],
            duration_days=src["duration_days"],
            daily_limit=src["daily_limit"],
            priority=src["priority"],
            description=src["description"],
            features=src["features"],
            max_devices=src["max_devices"],
            support_level=src["support_level"],
        )

    def delete_or_archive_plan(self, actor_id: int, plan_id: int) -> str:
        """Never deletes historical subscription/payment records; archives if referenced."""
        if not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can delete packages.")
        plan = self.get_plan(plan_id=plan_id)
        if not plan:
            raise ValueError("Package not found.")

        now = iso_utc()
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                ref_sub = conn.execute("SELECT 1 FROM premium_subscriptions WHERE plan_id = ? LIMIT 1", (plan_id,)).fetchone()
                ref_pay = conn.execute("SELECT 1 FROM premium_payments WHERE plan_id = ? LIMIT 1", (plan_id,)).fetchone()
                if ref_sub or ref_pay:
                    conn.execute(
                        "UPDATE premium_plans SET status = 'ARCHIVED', updated_at = ? WHERE id = ?",
                        (now, plan_id),
                    )
                    outcome = "ARCHIVED"
                else:
                    conn.execute("DELETE FROM premium_plans WHERE id = ?", (plan_id,))
                    outcome = "DELETED"
                self._log_audit_tx(conn, actor_id, "DELETE_PLAN", None, plan["plan_code"], plan, {"outcome": outcome}, "SUCCESS", now)
                conn.commit()
        return outcome

    # ------------------ 6. Subscription Engine ------------------
    def _expire_due_subscriptions_tx(self, conn: sqlite3.Connection, now_dt: datetime) -> None:
        now_iso = iso_utc(now_dt)
        rows = conn.execute(
            """
            SELECT sub_code, user_id, expires_at
            FROM premium_subscriptions
            WHERE status = 'ACTIVE' AND expires_at IS NOT NULL AND expires_at <= ?
            """,
            (now_iso,),
        ).fetchall()
        for sub_code, user_id, old_exp in rows:
            conn.execute(
                "UPDATE premium_subscriptions SET status = 'EXPIRED', updated_at = ? WHERE sub_code = ?",
                (now_iso, sub_code),
            )
            conn.execute(
                """
                INSERT INTO subscription_history (
                    sub_code, user_id, action, old_status, new_status,
                    old_expires_at, new_expires_at, actor_id, details, created_at
                ) VALUES (?, ?, 'EXPIRE', 'ACTIVE', 'EXPIRED', ?, ?, NULL, 'Automatic expiry', ?)
                """,
                (sub_code, user_id, old_exp, old_exp, now_iso),
            )

    def get_active_subscription(self, user_id: int) -> dict | None:
        now_dt = utc_now()
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                self._expire_due_subscriptions_tx(conn, now_dt)
                conn.row_factory = sqlite3.Row
                row = conn.execute(
                    """
                    SELECT * FROM premium_subscriptions
                    WHERE user_id = ? AND status = 'ACTIVE'
                    ORDER BY id DESC LIMIT 1
                    """,
                    (int(user_id),),
                ).fetchone()
                conn.commit()
        if not row:
            return None
        d = dict(row)
        try:
            d["snapshot"] = json.loads(d.get("plan_snapshot_json") or "{}")
        except json.JSONDecodeError:
            d["snapshot"] = {}
        return d

    def get_latest_subscription(self, user_id: int) -> dict | None:
        now_dt = utc_now()
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                self._expire_due_subscriptions_tx(conn, now_dt)
                conn.row_factory = sqlite3.Row
                row = conn.execute(
                    "SELECT * FROM premium_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1",
                    (int(user_id),),
                ).fetchone()
                conn.commit()
        if not row:
            return None
        d = dict(row)
        try:
            d["snapshot"] = json.loads(d.get("plan_snapshot_json") or "{}")
        except json.JSONDecodeError:
            d["snapshot"] = {}
        return d

    def grant_or_set_subscription(
        self,
        user_id: int,
        plan_code: str,
        duration_days_override: int | None = None,
        payment_ref: str | None = None,
        actor_id: int | None = None,
        action_label: str = "GRANT",
    ) -> dict:
        plan = self.get_plan(plan_code=plan_code)
        if not plan:
            raise ValueError(f"Unknown plan: {plan_code}")

        tz_name = self.get_setting("timezone", "Asia/Dhaka")
        day_key = current_day_key(tz_name)
        now_dt = utc_now()
        now_iso = iso_utc(now_dt)

        dur_days = duration_days_override if duration_days_override is not None else plan["duration_days"]
        expires_iso = iso_utc(now_dt + timedelta(days=int(dur_days))) if dur_days is not None else None

        snapshot = {
            "plan_code": plan["plan_code"],
            "name": plan["name"],
            "price": plan["price"],
            "currency": plan["currency"],
            "duration_days": dur_days,
            "daily_limit": plan["daily_limit"],
            "priority": plan["priority"],
            "max_devices": plan["max_devices"],
            "support_level": plan["support_level"],
            "features": plan["features"],
        }
        sub_code = f"SUB-{uuid.uuid4().hex[:10].upper()}"

        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                prev_active = conn.execute(
                    "SELECT sub_code, expires_at FROM premium_subscriptions WHERE user_id = ? AND status = 'ACTIVE'",
                    (int(user_id),),
                ).fetchall()
                for old_code, old_exp in prev_active:
                    conn.execute(
                        "UPDATE premium_subscriptions SET status = 'CANCELLED', updated_at = ? WHERE sub_code = ?",
                        (now_iso, old_code),
                    )
                    conn.execute(
                        """
                        INSERT INTO subscription_history (
                            sub_code, user_id, action, old_status, new_status,
                            old_plan_code, new_plan_code, old_expires_at, new_expires_at,
                            actor_id, details, created_at
                        ) VALUES (?, ?, 'SUPERSEDED', 'ACTIVE', 'CANCELLED', ?, ?, ?, ?, ?, 'Replaced by new plan', ?)
                        """,
                        (old_code, user_id, old_code, plan["plan_code"], old_exp, expires_iso, actor_id, now_iso),
                    )

                conn.execute(
                    """
                    INSERT INTO premium_subscriptions (
                        sub_code, user_id, plan_id, plan_snapshot_json, start_at, expires_at,
                        status, daily_usage, last_reset_date, payment_ref, internal_note,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', 0, ?, ?, '', ?, ?)
                    """,
                    (
                        sub_code, int(user_id), plan["id"], json.dumps(snapshot),
                        now_iso, expires_iso, day_key, payment_ref, now_iso, now_iso,
                    ),
                )
                conn.execute(
                    """
                    INSERT INTO subscription_history (
                        sub_code, user_id, action, old_status, new_status,
                        old_plan_code, new_plan_code, old_expires_at, new_expires_at,
                        actor_id, details, created_at
                    ) VALUES (?, ?, ?, NULL, 'ACTIVE', NULL, ?, NULL, ?, ?, ?, ?)
                    """,
                    (sub_code, user_id, action_label, plan["plan_code"], expires_iso, actor_id, f"Ref={payment_ref or 'N/A'}", now_iso),
                )
                if actor_id is not None:
                    self._log_audit_tx(
                        conn, actor_id, action_label, int(user_id), sub_code,
                        None, {"plan_code": plan["plan_code"], "expires_at": expires_iso}, "SUCCESS", now_iso,
                    )
                conn.commit()
        return self.get_active_subscription(user_id)

    def extend_subscription(self, user_id: int, extra_days: int, actor_id: int | None = None, from_now: bool = False) -> dict:
        if extra_days <= 0:
            raise ValueError("Extension days must be positive.")
        now_dt = utc_now()
        now_iso = iso_utc(now_dt)
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                self._expire_due_subscriptions_tx(conn, now_dt)
                conn.row_factory = sqlite3.Row
                row = conn.execute(
                    "SELECT * FROM premium_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1",
                    (int(user_id),),
                ).fetchone()
                if not row:
                    conn.rollback()
                    raise ValueError("User has no subscription record to extend.")

                sub = dict(row)
                snap = json.loads(sub.get("plan_snapshot_json") or "{}")
                old_exp_dt = parse_iso_utc(sub["expires_at"])

                if not from_now and sub["status"] == "ACTIVE" and old_exp_dt and old_exp_dt > now_dt:
                    base_dt = old_exp_dt
                else:
                    base_dt = now_dt

                new_exp_dt = base_dt + timedelta(days=int(extra_days))
                new_exp_iso = iso_utc(new_exp_dt)
                old_status = sub["status"]

                conn.execute(
                    """
                    UPDATE premium_subscriptions
                    SET status = 'ACTIVE', expires_at = ?, updated_at = ?
                    WHERE sub_code = ?
                    """,
                    (new_exp_iso, now_iso, sub["sub_code"]),
                )
                conn.execute(
                    """
                    INSERT INTO subscription_history (
                        sub_code, user_id, action, old_status, new_status,
                        old_plan_code, new_plan_code, old_expires_at, new_expires_at,
                        actor_id, details, created_at
                    ) VALUES (?, ?, 'EXTEND', ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        sub["sub_code"], user_id, old_status,
                        snap.get("plan_code"), snap.get("plan_code"),
                        sub["expires_at"], new_exp_iso, actor_id,
                        f"+{extra_days} days", now_iso,
                    ),
                )
                if actor_id is not None:
                    self._log_audit_tx(
                        conn, actor_id, "EXTEND_SUBSCRIPTION", int(user_id), sub["sub_code"],
                        {"expires_at": sub["expires_at"], "status": old_status},
                        {"expires_at": new_exp_iso, "status": "ACTIVE"}, "SUCCESS", now_iso,
                    )
                conn.commit()
        return self.get_active_subscription(user_id)

    def change_subscription_status(self, user_id: int, new_status: str, actor_id: int, note: str = "") -> dict | None:
        if not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can change subscription status.")
        valid = {"ACTIVE", "EXPIRED", "CANCELLED", "SUSPENDED", "PAUSED"}
        if new_status not in valid:
            raise ValueError(f"Invalid status: {new_status}")
        now_iso = iso_utc()
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                conn.row_factory = sqlite3.Row
                row = conn.execute(
                    "SELECT * FROM premium_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1",
                    (int(user_id),),
                ).fetchone()
                if not row:
                    conn.rollback()
                    return None
                sub = dict(row)
                old_status = sub["status"]
                conn.execute(
                    "UPDATE premium_subscriptions SET status = ?, internal_note = CASE WHEN ? != '' THEN ? ELSE internal_note END, updated_at = ? WHERE sub_code = ?",
                    (new_status, note, note, now_iso, sub["sub_code"]),
                )
                conn.execute(
                    """
                    INSERT INTO subscription_history (
                        sub_code, user_id, action, old_status, new_status,
                        old_plan_code, new_plan_code, old_expires_at, new_expires_at,
                        actor_id, details, created_at
                    ) VALUES (?, ?, 'STATUS_CHANGE', ?, ?, NULL, NULL, ?, ?, ?, ?, ?)
                    """,
                    (sub["sub_code"], user_id, old_status, new_status, sub["expires_at"], sub["expires_at"], actor_id, note, now_iso),
                )
                self._log_audit_tx(conn, actor_id, f"STATUS_{new_status}", int(user_id), sub["sub_code"], old_status, new_status, "SUCCESS", now_iso)
                conn.commit()
        return self.get_latest_subscription(user_id)

    def revoke_to_free(self, user_id: int, actor_id: int, reason: str = "Revoked by Owner") -> dict:
        if not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can revoke subscriptions.")
        sub = self.grant_or_set_subscription(
            user_id=user_id,
            plan_code="FREE",
            duration_days_override=None,
            payment_ref="REVOKE",
            actor_id=actor_id,
            action_label="REVOKE_TO_FREE",
        )
        self.log_audit(actor_id, "REVOKE_PREMIUM", user_id, sub["sub_code"], "PAID", "FREE", reason)
        return sub

    # ------------------ 9. Upgrade & Proration ------------------
    def calculate_upgrade_quote(self, user_id: int, target_plan_code: str) -> dict:
        target_plan = self.get_plan(plan_code=target_plan_code)
        if not target_plan:
            raise ValueError("Target plan not found.")
        active = self.get_active_subscription(user_id)
        proration_on = self.get_setting("proration_enabled", "1") == "1"
        credit = 0.0
        remaining_days = 0
        current_plan_code = "FREE"

        if active:
            snap = active.get("snapshot", {})
            current_plan_code = snap.get("plan_code", "FREE")
            old_price = float(snap.get("price", 0.0))
            old_dur = snap.get("duration_days")
            exp_dt = parse_iso_utc(active.get("expires_at"))
            if proration_on and old_dur and old_dur > 0 and exp_dt and exp_dt > utc_now():
                rem_sec = (exp_dt - utc_now()).total_seconds()
                remaining_days = max(0, int(rem_sec // 86400))
                ratio = min(1.0, rem_sec / (old_dur * 86400.0))
                credit = round(old_price * ratio, 2)

        gross = round(float(target_plan["price"]), 2)
        net = round(max(0.0, gross - credit), 2)
        return {
            "current_plan_code": current_plan_code,
            "target_plan_code": target_plan["plan_code"],
            "target_plan": target_plan,
            "remaining_days": remaining_days,
            "proration_credit": credit,
            "gross_price": gross,
            "net_price": net,
            "currency": target_plan["currency"],
        }

    # ------------------ 7. Daily Usage Limit System ------------------
    def get_effective_daily_limit(self, user_id: int) -> tuple[int, str, str]:
        """Returns (daily_limit, plan_name, sub_status)."""
        active = self.get_active_subscription(user_id)
        if active:
            snap = active.get("snapshot", {})
            return int(snap.get("daily_limit", 2)), str(snap.get("name", snap.get("plan_code", "ACTIVE"))), "ACTIVE"

        free_plan = self.get_plan(plan_code="FREE")
        if free_plan and free_plan.get("status") == "ACTIVE":
            return int(free_plan["daily_limit"]), str(free_plan["name"]), "FREE_DEFAULT"

        latest = self.get_latest_subscription(user_id)
        return 0, "NONE", latest["status"] if latest else "NONE"

    def get_used_today(self, user_id: int, day_key: str | None = None) -> int:
        tz_name = self.get_setting("timezone", "Asia/Dhaka")
        dk = day_key or current_day_key(tz_name)
        with self._connect() as conn:
            row = conn.execute(
                "SELECT used_count FROM usage_daily_counters WHERE user_id = ? AND day_key = ?",
                (int(user_id), dk),
            ).fetchone()
        return int(row[0]) if row else 0

    def reset_daily_usage(self, user_id: int, actor_id: int | None = None) -> None:
        if actor_id is not None and not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can reset user usage.")
        tz_name = self.get_setting("timezone", "Asia/Dhaka")
        dk = current_day_key(tz_name)
        now_iso = iso_utc()
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                conn.execute(
                    """
                    INSERT INTO usage_daily_counters (user_id, day_key, used_count, updated_at)
                    VALUES (?, ?, 0, ?)
                    ON CONFLICT(user_id, day_key) DO UPDATE SET used_count = 0, updated_at = excluded.updated_at
                    """,
                    (int(user_id), dk, now_iso),
                )
                conn.execute(
                    "UPDATE premium_subscriptions SET daily_usage = 0, last_reset_date = ?, updated_at = ? WHERE user_id = ? AND status = 'ACTIVE'",
                    (dk, now_iso, int(user_id)),
                )
                if actor_id is not None:
                    self._log_audit_tx(conn, actor_id, "RESET_DAILY_USAGE", int(user_id), dk, None, "0", "SUCCESS", now_iso)
                conn.commit()

    def consume_quota_atomic(
        self,
        user_id: int,
        operation_type: str = "otp_operation",
        units: int = 1,
        meta: dict | None = None,
    ) -> tuple[bool, str]:
        """
        Atomically verifies subscription & daily quota and charges usage at the billing point.
        Returns (allowed, message_if_denied).
        """
        if self.is_bot_owner(user_id):
            return True, ""

        tz_name = self.get_setting("timezone", "Asia/Dhaka")
        billing_point = self.get_setting("billing_point", "on_otp_verified")
        day_key = current_day_key(tz_name)
        now_dt = utc_now()
        now_iso = iso_utc(now_dt)

        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                self._expire_due_subscriptions_tx(conn, now_dt)

                row = conn.execute(
                    "SELECT * FROM premium_subscriptions WHERE user_id = ? AND status = 'ACTIVE' ORDER BY id DESC LIMIT 1",
                    (int(user_id),),
                ).fetchone()

                if row:
                    cols = [c[1] for c in conn.execute("PRAGMA table_info(premium_subscriptions)").fetchall()]
                    sub = dict(zip(cols, row))
                    snap = json.loads(sub.get("plan_snapshot_json") or "{}")
                    daily_limit = int(snap.get("daily_limit", 2))
                    plan_name = str(snap.get("name", snap.get("plan_code", "PLAN")))
                    sub_code = sub["sub_code"]
                else:
                    latest = conn.execute(
                        "SELECT status FROM premium_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1",
                        (int(user_id),),
                    ).fetchone()
                    if latest and latest[0] in {"SUSPENDED", "PAUSED", "CANCELLED"}:
                        conn.commit()
                        return False, self._p_tr(user_id, "no_active_sub", status=latest[0])

                    free_plan = conn.execute(
                        "SELECT name, daily_limit, status FROM premium_plans WHERE plan_code = 'FREE'"
                    ).fetchone()
                    if not free_plan or free_plan[2] != "ACTIVE":
                        conn.commit()
                        return False, self._p_tr(user_id, "no_active_sub", status="INACTIVE")
                    daily_limit = int(free_plan[1])
                    plan_name = str(free_plan[0])
                    sub_code = None

                counter_row = conn.execute(
                    "SELECT used_count FROM usage_daily_counters WHERE user_id = ? AND day_key = ?",
                    (int(user_id), day_key),
                ).fetchone()
                used_today = int(counter_row[0]) if counter_row else 0

                if used_today + int(units) > daily_limit:
                    conn.commit()
                    rem = max(0, daily_limit - used_today)
                    msg = self._p_tr(
                        user_id,
                        "quota_exceeded",
                        plan_name=plan_name,
                        daily_limit=daily_limit,
                        used_today=used_today,
                        remaining=rem,
                    )
                    return False, msg

                new_used = used_today + int(units)
                conn.execute(
                    """
                    INSERT INTO usage_daily_counters (user_id, day_key, used_count, updated_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(user_id, day_key) DO UPDATE
                        SET used_count = excluded.used_count, updated_at = excluded.updated_at
                    """,
                    (int(user_id), day_key, new_used, now_iso),
                )
                if sub_code:
                    sub_daily = new_used if sub["last_reset_date"] == day_key else int(units)
                    conn.execute(
                        "UPDATE premium_subscriptions SET daily_usage = ?, last_reset_date = ?, updated_at = ? WHERE sub_code = ?",
                        (sub_daily, day_key, now_iso, sub_code),
                    )
                conn.execute(
                    """
                    INSERT INTO subscription_usage (
                        user_id, sub_code, operation_type, billing_point,
                        units, status, meta_json, created_at
                    ) VALUES (?, ?, ?, ?, ?, 'CHARGED', ?, ?)
                    """,
                    (int(user_id), sub_code, operation_type, billing_point, int(units), json.dumps(meta or {}), now_iso),
                )
                conn.commit()
                return True, ""

    # ------------------ 8. Payment Management ------------------
    def create_manual_payment(
        self,
        user_id: int,
        plan_code: str,
        method_name: str,
        tx_reference: str,
        proof_text: str,
        promo_code: str | None = None,
        gift_recipient_id: int | None = None,
    ) -> dict:
        plan = self.get_plan(plan_code=plan_code)
        if not plan or plan["status"] != "ACTIVE":
            raise ValueError("Selected package is not active.")

        gross = round(float(plan["price"]), 2)
        discount = 0.0
        applied_promo = None
        bonus_days = 0

        if promo_code:
            promo = self._validate_promo_for_user(promo_code.strip().upper(), user_id, plan["plan_code"])
            applied_promo = promo["code"]
            if promo["discount_type"] == "PERCENT":
                discount = round(gross * (float(promo["discount_value"]) / 100.0), 2)
            elif promo["discount_type"] == "FIXED":
                discount = round(min(gross, float(promo["discount_value"])), 2)
            elif promo["discount_type"] == "BONUS_DAYS":
                bonus_days = int(promo["discount_value"])

        net = round(max(0.0, gross - discount), 2)
        payment_code = f"PAY-{uuid.uuid4().hex[:10].upper()}"
        gift_code = f"GIFT-{uuid.uuid4().hex[:8].upper()}" if gift_recipient_id else None
        purpose = "GIFT" if gift_recipient_id else "SUBSCRIBE"
        now_iso = iso_utc()

        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                conn.execute(
                    """
                    INSERT INTO premium_payments (
                        payment_code, user_id, plan_id, purpose, method_type, gateway_code,
                        amount_gross, discount_amount, amount_net, currency, tx_reference,
                        proof_text, status, promo_code, gift_code, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, 'MANUAL', ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)
                    """,
                    (
                        payment_code, int(user_id), plan["id"], purpose, method_name,
                        gross, discount, net, plan["currency"], tx_reference.strip(),
                        proof_text.strip(), applied_promo, gift_code, now_iso, now_iso,
                    ),
                )
                if gift_recipient_id:
                    g_exp = iso_utc(utc_now() + timedelta(days=int(self.get_setting("gift_expiry_days", "14"))))
                    g_days = int(plan["duration_days"] or self.get_setting("gift_default_days", "30"))
                    conn.execute(
                        """
                        INSERT INTO gift_subscriptions (
                            gift_code, giver_id, recipient_id, plan_id, duration_days,
                            is_free_grant, status, expires_at, created_at
                        ) VALUES (?, ?, ?, ?, ?, 0, 'PENDING', ?, ?)
                        """,
                        (gift_code, int(user_id), int(gift_recipient_id), plan["id"], g_days, g_exp, now_iso),
                    )
                conn.commit()

        # Notify Bot Owners only
        for oid in sorted(self.owner_ids):
            try:
                self.bot.send_message(
                    oid,
                    f"💳 **New Manual Payment Request**\n"
                    f"• Payment: `{payment_code}`\n"
                    f"• User: `{user_id}`\n"
                    f"• Plan: `{plan['plan_code']}`\n"
                    f"• Amount Net: `{net} {plan['currency']}` (Promo: `{applied_promo or 'None'}`)\n"
                    f"• Method: `{method_name}`\n"
                    f"• Tx Ref: `{tx_reference}`\n"
                    f"• Proof: {proof_text}",
                    parse_mode="Markdown",
                )
            except Exception:
                pass

        return self.get_payment(payment_code)

    def get_payment(self, payment_code: str) -> dict | None:
        with self._connect() as conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute("SELECT * FROM premium_payments WHERE payment_code = ?", (payment_code.strip(),)).fetchone()
        return dict(row) if row else None

    def approve_payment(self, payment_code: str, actor_id: int, note: str = "") -> tuple[bool, str]:
        if not self.is_bot_owner(actor_id):
            return False, "Only Bot Owner can approve payments."

        now_iso = iso_utc()
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                conn.row_factory = sqlite3.Row
                row = conn.execute("SELECT * FROM premium_payments WHERE payment_code = ?", (payment_code.strip(),)).fetchone()
                if not row:
                    conn.rollback()
                    return False, "Payment not found."
                pay = dict(row)
                if pay["status"] != "PENDING":
                    conn.rollback()
                    return False, f"Payment already processed ({pay['status']}). Duplicate approval blocked."

                plan_row = conn.execute("SELECT * FROM premium_plans WHERE id = ?", (pay["plan_id"],)).fetchone()
                if not plan_row:
                    conn.rollback()
                    return False, "Associated package not found."
                plan = dict(plan_row)

                conn.execute(
                    """
                    UPDATE premium_payments
                    SET status = 'APPROVED', reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ?
                    WHERE payment_code = ? AND status = 'PENDING'
                    """,
                    (int(actor_id), now_iso, note, now_iso, payment_code.strip()),
                )
                conn.execute(
                    """
                    INSERT OR IGNORE INTO payment_transactions (
                        payment_code, user_id, event_type, external_tx_id, amount, currency, raw_meta_json, created_at
                    ) VALUES (?, ?, 'APPROVED', ?, ?, ?, ?, ?)
                    """,
                    (
                        payment_code.strip(), pay["user_id"], pay["tx_reference"],
                        pay["amount_net"], pay["currency"], json.dumps({"actor_id": actor_id, "note": note}), now_iso,
                    ),
                )

                bonus_days = 0
                if pay.get("promo_code"):
                    p_row = conn.execute("SELECT * FROM promo_codes WHERE code = ?", (pay["promo_code"],)).fetchone()
                    if p_row:
                        p = dict(p_row)
                        if p["discount_type"] == "BONUS_DAYS":
                            bonus_days = int(p["discount_value"])
                        conn.execute("UPDATE promo_codes SET used_count = used_count + 1 WHERE code = ?", (p["code"],))
                        conn.execute(
                            """
                            INSERT INTO promo_redemptions (promo_code, user_id, payment_code, benefit_summary, redeemed_at)
                            VALUES (?, ?, ?, ?, ?)
                            """,
                            (p["code"], pay["user_id"], payment_code.strip(), f"{p['discount_type']}:{p['discount_value']}", now_iso),
                        )

                if pay["purpose"] == "GIFT" and pay.get("gift_code"):
                    pass
                else:
                    tz_name = self.get_setting("timezone", "Asia/Dhaka")
                    day_key = current_day_key(tz_name)
                    base_days = int(plan["duration_days"]) if plan["duration_days"] is not None else None
                    total_days = (base_days + bonus_days) if base_days is not None else (bonus_days if bonus_days > 0 else None)
                    exp_iso = iso_utc(utc_now() + timedelta(days=total_days)) if total_days is not None else None
                    sub_code = f"SUB-{uuid.uuid4().hex[:10].upper()}"
                    snap = {
                        "plan_code": plan["plan_code"],
                        "name": plan["name"],
                        "price": plan["price"],
                        "currency": plan["currency"],
                        "duration_days": total_days,
                        "daily_limit": plan["daily_limit"],
                        "priority": plan["priority"],
                        "max_devices": plan["max_devices"],
                        "support_level": plan["support_level"],
                        "features": json.loads(plan.get("features_json") or "[]"),
                    }
                    conn.execute(
                        "UPDATE premium_subscriptions SET status = 'CANCELLED', updated_at = ? WHERE user_id = ? AND status = 'ACTIVE'",
                        (now_iso, pay["user_id"]),
                    )
                    conn.execute(
                        """
                        INSERT INTO premium_subscriptions (
                            sub_code, user_id, plan_id, plan_snapshot_json, start_at, expires_at,
                            status, daily_usage, last_reset_date, payment_ref, internal_note,
                            created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', 0, ?, ?, '', ?, ?)
                        """,
                        (sub_code, pay["user_id"], plan["id"], json.dumps(snap), now_iso, exp_iso, day_key, payment_code.strip(), now_iso, now_iso),
                    )
                    conn.execute(
                        """
                        INSERT INTO subscription_history (
                            sub_code, user_id, action, old_status, new_status,
                            old_plan_code, new_plan_code, old_expires_at, new_expires_at,
                            actor_id, details, created_at
                        ) VALUES (?, ?, 'PAYMENT_APPROVED', NULL, 'ACTIVE', NULL, ?, NULL, ?, ?, ?, ?)
                        """,
                        (sub_code, pay["user_id"], plan["plan_code"], exp_iso, actor_id, f"Payment={payment_code.strip()}", now_iso),
                    )

                self._log_audit_tx(
                    conn, actor_id, "APPROVE_PAYMENT", pay["user_id"], payment_code.strip(),
                    "PENDING", "APPROVED", "SUCCESS", now_iso,
                )
                conn.commit()

        try:
            self.bot.send_message(
                pay["user_id"],
                f"✅ **Payment Approved (`{payment_code}`)**\nYour `{plan['name']}` membership is now ACTIVE!",
                parse_mode="Markdown",
            )
        except Exception:
            pass
        return True, f"Payment `{payment_code}` approved."

    def reject_or_refund_payment(self, payment_code: str, actor_id: int, new_status: str = "REJECTED", note: str = "") -> tuple[bool, str]:
        if not self.is_bot_owner(actor_id):
            return False, "Only Bot Owner can modify payment status."
        if new_status not in {"REJECTED", "REFUNDED"}:
            return False, "Invalid action."
        now_iso = iso_utc()
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                row = conn.execute("SELECT user_id, status FROM premium_payments WHERE payment_code = ?", (payment_code.strip(),)).fetchone()
                if not row:
                    conn.rollback()
                    return False, "Payment not found."
                target_uid, old_st = row[0], row[1]
                conn.execute(
                    """
                    UPDATE premium_payments
                    SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ?
                    WHERE payment_code = ?
                    """,
                    (new_status, int(actor_id), now_iso, note, now_iso, payment_code.strip()),
                )
                self._log_audit_tx(conn, actor_id, f"PAYMENT_{new_status}", target_uid, payment_code.strip(), old_st, new_status, "SUCCESS", now_iso)
                conn.commit()
        try:
            self.bot.send_message(target_uid, f"ℹ️ Payment `{payment_code}` status updated to **{new_status}**.", parse_mode="Markdown")
        except Exception:
            pass
        return True, f"Payment `{payment_code}` marked as {new_status}."

    def process_gateway_webhook(self, gateway_code: str, payload_bytes: bytes, signature_header: str, event_data: dict) -> tuple[bool, str]:
        gw = self._gateways.get(gateway_code.upper())
        if not gw:
            return False, "Unknown payment gateway."
        if not gw.verify_signature(payload_bytes, signature_header):
            return False, "Invalid webhook signature."

        ext_tx_id = str(event_data.get("external_tx_id") or "").strip()
        payment_code = str(event_data.get("payment_code") or "").strip()
        status = str(event_data.get("status") or "").upper()
        if not ext_tx_id or not payment_code:
            return False, "Missing transaction or payment reference."

        now_iso = iso_utc()
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                dup = conn.execute("SELECT 1 FROM payment_transactions WHERE external_tx_id = ?", (ext_tx_id,)).fetchone()
                if dup:
                    conn.rollback()
                    return False, "Duplicate webhook event ignored (idempotent)."

                pay = conn.execute("SELECT user_id, status FROM premium_payments WHERE payment_code = ?", (payment_code,)).fetchone()
                if not pay:
                    conn.rollback()
                    return False, "Payment record not found."

                conn.execute(
                    """
                    INSERT INTO payment_transactions (payment_code, user_id, event_type, external_tx_id, amount, currency, raw_meta_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (payment_code, pay[0], status, ext_tx_id, float(event_data.get("amount", 0.0)), str(event_data.get("currency", "USD")), json.dumps(event_data), now_iso),
                )
                if status in {"FAILED", "TIMEOUT"}:
                    conn.execute(
                        "UPDATE premium_payments SET status = ?, updated_at = ? WHERE payment_code = ? AND status = 'PENDING'",
                        (status, now_iso, payment_code),
                    )
                    conn.commit()
                    return True, f"Recorded {status}."
                conn.commit()

        if status == "SUCCEEDED":
            owner_actor = next(iter(sorted(self.owner_ids)), 0)
            ok, msg = self.approve_payment(payment_code, owner_actor, note=f"Auto-verified via {gateway_code} ({ext_tx_id})")
            return ok, msg
        return False, f"Unhandled webhook status: {status}"

    # ------------------ 10. Promo Codes ------------------
    def create_promo_code(
        self,
        actor_id: int,
        code: str,
        discount_type: str,
        discount_value: float,
        applicable_plan_code: str | None = None,
        max_uses: int = 100,
        per_user_limit: int = 1,
        days_valid: int | None = 30,
    ) -> dict:
        if not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can create promo codes.")
        clean_code = code.strip().upper()
        dtype = discount_type.strip().upper()
        if dtype not in {"PERCENT", "FIXED", "BONUS_DAYS", "FREE_TRIAL"}:
            raise ValueError("Invalid promo discount type.")
        exp_iso = iso_utc(utc_now() + timedelta(days=int(days_valid))) if days_valid else None
        now_iso = iso_utc()
        plan_filter = applicable_plan_code.strip().upper() if applicable_plan_code and applicable_plan_code.strip().upper() != "ALL" else None

        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                conn.execute(
                    """
                    INSERT INTO promo_codes (
                        code, discount_type, discount_value, applicable_plan_code,
                        max_uses, per_user_limit, used_count, expires_at, is_active, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1, ?)
                    """,
                    (clean_code, dtype, float(discount_value), plan_filter, int(max_uses), int(per_user_limit), exp_iso, now_iso),
                )
                self._log_audit_tx(conn, actor_id, "CREATE_PROMO", None, clean_code, None, {"type": dtype, "value": discount_value}, "SUCCESS", now_iso)
                conn.commit()
        return {"code": clean_code, "type": dtype, "value": discount_value}

    def _validate_promo_for_user(self, code: str, user_id: int, plan_code: str | None = None) -> dict:
        with self._connect() as conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute("SELECT * FROM promo_codes WHERE code = ?", (code.strip().upper(),)).fetchone()
            if not row:
                raise ValueError("Promo code not found.")
            promo = dict(row)
            if not promo["is_active"]:
                raise ValueError("Promo code is disabled.")
            if promo["expires_at"]:
                exp_dt = parse_iso_utc(promo["expires_at"])
                if exp_dt and exp_dt <= utc_now():
                    raise ValueError("Promo code has expired.")
            if int(promo["used_count"]) >= int(promo["max_uses"]):
                raise ValueError("Promo code usage limit reached.")
            user_uses = conn.execute(
                "SELECT COUNT(*) FROM promo_redemptions WHERE promo_code = ? AND user_id = ?",
                (promo["code"], int(user_id)),
            ).fetchone()[0]
            if int(user_uses) >= int(promo["per_user_limit"]):
                raise ValueError("You have already reached the redemption limit for this promo code.")
            if promo["applicable_plan_code"] and plan_code and promo["applicable_plan_code"] != plan_code.upper():
                raise ValueError(f"Promo code only applies to {promo['applicable_plan_code']}.")
            return promo

    def redeem_promo_code(self, user_id: int, code: str) -> tuple[bool, str]:
        clean_code = code.strip().upper()
        now_iso = iso_utc()
        try:
            promo = self._validate_promo_for_user(clean_code, user_id, None)
        except ValueError as exc:
            return False, str(exc)

        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                fresh = conn.execute("SELECT * FROM promo_codes WHERE code = ? AND is_active = 1", (clean_code,)).fetchone()
                if not fresh:
                    conn.rollback()
                    return False, "Promo code unavailable."
                used_global = conn.execute("SELECT used_count, max_uses, per_user_limit, discount_type, discount_value, applicable_plan_code FROM promo_codes WHERE code = ?", (clean_code,)).fetchone()
                if used_global[0] >= used_global[1]:
                    conn.rollback()
                    return False, "Promo max usage reached."
                u_cnt = conn.execute("SELECT COUNT(*) FROM promo_redemptions WHERE promo_code = ? AND user_id = ?", (clean_code, int(user_id))).fetchone()[0]
                if u_cnt >= used_global[2]:
                    conn.rollback()
                    return False, "Per-user promo limit reached."

                dtype, dval, app_plan = used_global[3], float(used_global[4]), used_global[5]
                conn.execute("UPDATE promo_codes SET used_count = used_count + 1 WHERE code = ?", (clean_code,))
                conn.execute(
                    "INSERT INTO promo_redemptions (promo_code, user_id, payment_code, benefit_summary, redeemed_at) VALUES (?, ?, NULL, ?, ?)",
                    (clean_code, int(user_id), f"{dtype}:{dval}", now_iso),
                )
                conn.commit()

        if dtype == "BONUS_DAYS":
            days = max(1, int(dval))
            latest = self.get_latest_subscription(user_id)
            if latest and latest.get("expires_at"):
                self.extend_subscription(user_id, days, actor_id=None)
            else:
                self.grant_or_set_subscription(user_id, app_plan or "BRONZE", duration_days_override=days, payment_ref=f"PROMO-{clean_code}", action_label="PROMO_BONUS")
            return True, f"Promo `{clean_code}` redeemed! Added {days} subscription day(s)."

        if dtype == "FREE_TRIAL":
            days = max(1, int(dval))
            self.grant_or_set_subscription(user_id, app_plan or "BRONZE", duration_days_override=days, payment_ref=f"TRIAL-{clean_code}", action_label="PROMO_TRIAL")
            return True, f"Trial promo `{clean_code}` activated for {days} day(s)."

        return True, f"Promo `{clean_code}` redeemed ({dtype}: {dval}). Apply `{clean_code}` when submitting a payment."

    # ------------------ 11. Referral & Reward System ------------------
    def get_or_create_referral_code(self, user_id: int) -> str:
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                row = conn.execute("SELECT ref_code FROM referral_codes WHERE user_id = ?", (int(user_id),)).fetchone()
                if row:
                    conn.commit()
                    return row[0]
                code = f"REF{user_id}{secrets.token_hex(2).upper()}"
                conn.execute(
                    "INSERT INTO referral_codes (user_id, ref_code, qualified_count, reward_days_earned, created_at) VALUES (?, ?, 0, 0, ?)",
                    (int(user_id), code, iso_utc()),
                )
                conn.commit()
                return code

    def register_referral_link(self, referred_user_id: int, ref_code: str) -> tuple[bool, str]:
        clean = (ref_code or "").strip().upper()
        if not clean:
            return False, "Empty referral code."
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                ref_row = conn.execute("SELECT user_id FROM referral_codes WHERE ref_code = ?", (clean,)).fetchone()
                if not ref_row:
                    conn.rollback()
                    return False, "Invalid referral code."
                referrer_id = int(ref_row[0])
                if referrer_id == int(referred_user_id):
                    conn.rollback()
                    return False, "Self-referral is not allowed."
                existing = conn.execute("SELECT referred_by FROM referral_codes WHERE user_id = ?", (int(referred_user_id),)).fetchone()
                if existing and existing[0] is not None:
                    conn.rollback()
                    return False, "Referral already bound."
                my_code = f"REF{referred_user_id}{secrets.token_hex(2).upper()}"
                conn.execute(
                    """
                    INSERT INTO referral_codes (user_id, ref_code, referred_by, qualified_count, reward_days_earned, created_at)
                    VALUES (?, ?, ?, 0, 0, ?)
                    ON CONFLICT(user_id) DO UPDATE SET referred_by = excluded.referred_by
                    """,
                    (int(referred_user_id), my_code, referrer_id, iso_utc()),
                )
                conn.commit()
                return True, f"Referral linked to `{referrer_id}`."

    def record_qualifying_referral_event(self, referred_user_id: int) -> None:
        """Issue reward after qualifying milestone (e.g. 5 referred users -> 3 premium days)."""
        req_count = max(1, int(self.get_setting("referral_required_count", "5")))
        reward_days = max(1, int(self.get_setting("referral_reward_days", "3")))
        max_days = max(0, int(self.get_setting("referral_max_reward_days", "90")))
        now_iso = iso_utc()

        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                row = conn.execute("SELECT referred_by FROM referral_codes WHERE user_id = ?", (int(referred_user_id),)).fetchone()
                if not row or not row[0]:
                    conn.commit()
                    return
                referrer_id = int(row[0])
                if referrer_id == int(referred_user_id):
                    conn.commit()
                    return
                already = conn.execute("SELECT 1 FROM referral_rewards WHERE referred_user_id = ?", (int(referred_user_id),)).fetchone()
                if already:
                    conn.commit()
                    return

                conn.execute(
                    "INSERT INTO referral_rewards (referrer_id, referred_user_id, reward_days, status, created_at) VALUES (?, ?, 0, 'QUALIFIED', ?)",
                    (referrer_id, int(referred_user_id), now_iso),
                )
                conn.execute(
                    "UPDATE referral_codes SET qualified_count = qualified_count + 1 WHERE user_id = ?",
                    (referrer_id,),
                )
                q_row = conn.execute("SELECT qualified_count, reward_days_earned FROM referral_codes WHERE user_id = ?", (referrer_id,)).fetchone()
                q_count = int(q_row[0]) if q_row else 0
                earned = int(q_row[1]) if q_row else 0
                should_grant = (q_count % req_count == 0) and (earned + reward_days <= max_days)
                if should_grant:
                    conn.execute(
                        "UPDATE referral_codes SET reward_days_earned = reward_days_earned + ? WHERE user_id = ?",
                        (reward_days, referrer_id),
                    )
                    conn.execute(
                        "UPDATE referral_rewards SET reward_days = ?, status = 'ISSUED' WHERE referred_user_id = ?",
                        (reward_days, int(referred_user_id)),
                    )
                conn.commit()

        if should_grant:
            try:
                latest = self.get_latest_subscription(referrer_id)
                if latest and latest.get("expires_at"):
                    self.extend_subscription(referrer_id, reward_days)
                else:
                    self.grant_or_set_subscription(referrer_id, "BRONZE", duration_days_override=reward_days, payment_ref="REF_REWARD")
                self.bot.send_message(
                    referrer_id,
                    f"🎉 **Referral Milestone Reached!** You earned **{reward_days} Premium Days**!",
                    parse_mode="Markdown",
                )
            except Exception:
                pass

    # ------------------ 12. Gift Subscriptions ------------------
    def grant_free_gift(self, actor_id: int, recipient_id: int, plan_code: str, duration_days: int) -> dict:
        if not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can grant free gift subscriptions.")
        plan = self.get_plan(plan_code=plan_code)
        if not plan:
            raise ValueError("Package not found.")
        code = f"GIFT-{uuid.uuid4().hex[:8].upper()}"
        now_iso = iso_utc()
        exp_iso = iso_utc(utc_now() + timedelta(days=int(self.get_setting("gift_expiry_days", "14"))))
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                conn.execute(
                    """
                    INSERT INTO gift_subscriptions (
                        gift_code, giver_id, recipient_id, plan_id, duration_days,
                        is_free_grant, status, expires_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, 1, 'PENDING', ?, ?)
                    """,
                    (code, int(actor_id), int(recipient_id), plan["id"], int(duration_days), exp_iso, now_iso),
                )
                self._log_audit_tx(conn, actor_id, "GRANT_FREE_GIFT", int(recipient_id), code, None, {"plan": plan["plan_code"], "days": duration_days}, "SUCCESS", now_iso)
                conn.commit()
        return {"gift_code": code, "recipient_id": recipient_id, "plan_code": plan["plan_code"], "days": duration_days}

    def redeem_gift(self, user_id: int, gift_code: str) -> tuple[bool, str]:
        clean = (gift_code or "").strip().upper()
        now_dt = utc_now()
        now_iso = iso_utc(now_dt)
        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                conn.row_factory = sqlite3.Row
                row = conn.execute("SELECT * FROM gift_subscriptions WHERE gift_code = ?", (clean,)).fetchone()
                if not row:
                    conn.rollback()
                    return False, "Gift code not found."
                gift = dict(row)
                if gift["status"] != "PENDING":
                    conn.rollback()
                    return False, f"Gift already {gift['status'].lower()}."
                if int(gift["recipient_id"]) != int(user_id):
                    conn.rollback()
                    return False, "This gift belongs to a different Telegram User ID."
                g_exp = parse_iso_utc(gift["expires_at"])
                if g_exp and g_exp <= now_dt:
                    conn.execute("UPDATE gift_subscriptions SET status = 'EXPIRED' WHERE gift_code = ?", (clean,))
                    conn.commit()
                    return False, "Gift code has expired."
                conn.execute(
                    "UPDATE gift_subscriptions SET status = 'REDEEMED', redeemed_at = ? WHERE gift_code = ? AND status = 'PENDING'",
                    (now_iso, clean),
                )
                conn.commit()

        plan = self.get_plan(plan_id=gift["plan_id"])
        if plan:
            self.grant_or_set_subscription(
                user_id=user_id,
                plan_code=plan["plan_code"],
                duration_days_override=int(gift["duration_days"]),
                payment_ref=clean,
                action_label="GIFT_REDEEMED",
            )
        return True, f"Gift `{clean}` redeemed! Enjoy {gift['duration_days']} day(s) of `{plan['name'] if plan else 'Premium'}`."

    # ------------------ 13. Free Trial System ------------------
    def start_free_trial(self, user_id: int) -> tuple[bool, str]:
        if self.get_setting("trial_enabled", "1") != "1":
            return False, "Free trials are currently disabled by the Owner."
        trial_days = max(1, int(self.get_setting("trial_duration_days", "3")))
        trial_plan = self.get_setting("trial_plan_code", "BRONZE")
        trial_limit = max(1, int(self.get_setting("trial_daily_limit", "15")))
        now_dt = utc_now()
        now_iso = iso_utc(now_dt)
        exp_iso = iso_utc(now_dt + timedelta(days=trial_days))

        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                existing = conn.execute("SELECT 1 FROM subscription_trials WHERE user_id = ?", (int(user_id),)).fetchone()
                if existing:
                    conn.rollback()
                    return False, "You have already used your one-time free trial."
                conn.execute(
                    """
                    INSERT INTO subscription_trials (user_id, plan_code, duration_days, daily_limit, starts_at, expires_at, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (int(user_id), trial_plan, trial_days, trial_limit, now_iso, exp_iso, now_iso),
                )
                conn.commit()

        self.grant_or_set_subscription(
            user_id=user_id,
            plan_code=trial_plan,
            duration_days_override=trial_days,
            payment_ref="FREE_TRIAL",
            action_label="FREE_TRIAL",
        )
        return True, f"Free trial activated for {trial_days} day(s) ({trial_limit} ops/day)."

    # ------------------ 14. Expiry Notification Background Loop ------------------
    def start_expiry_notifier(self, interval_seconds: int = 300) -> None:
        if self._notifier_thread and self._notifier_thread.is_alive():
            return

        def _loop():
            while not self._stop_event.wait(interval_seconds):
                try:
                    self.run_expiry_notification_pass()
                except Exception:
                    logger.exception("Error in expiry notifier pass")

        self._notifier_thread = threading.Thread(target=_loop, daemon=True)
        self._notifier_thread.start()

    def stop_expiry_notifier(self) -> None:
        self._stop_event.set()

    def run_expiry_notification_pass(self) -> int:
        tz_name = self.get_setting("timezone", "Asia/Dhaka")
        stages = [s.strip() for s in self.get_setting("notify_stages", "3d,1d,1h,0d").split(",") if s.strip()]
        now_dt = utc_now()
        now_iso = iso_utc(now_dt)
        sent_total = 0

        with self._db_lock:
            with self._connect() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                self._expire_due_subscriptions_tx(conn, now_dt)
                rows = conn.execute(
                    """
                    SELECT sub_code, user_id, plan_snapshot_json, expires_at, status
                    FROM premium_subscriptions
                    WHERE expires_at IS NOT NULL AND status IN ('ACTIVE', 'EXPIRED')
                    """
                ).fetchall()

                for sub_code, uid, snap_json, exp_str, st in rows:
                    exp_dt = parse_iso_utc(exp_str)
                    if not exp_dt:
                        continue
                    rem_sec = (exp_dt - now_dt).total_seconds()
                    snap = json.loads(snap_json or "{}")
                    plan_name = snap.get("name", snap.get("plan_code", "Plan"))
                    exp_fmt = format_in_tz(exp_str, tz_name)

                    triggered_stage = None
                    if st == "EXPIRED" and "0d" in stages:
                        triggered_stage = "0d"
                    elif st == "ACTIVE":
                        if "1h" in stages and 0 < rem_sec <= 3600:
                            triggered_stage = "1h"
                        elif "1d" in stages and 0 < rem_sec <= 86400:
                            triggered_stage = "1d"
                        elif "3d" in stages and 0 < rem_sec <= 259200:
                            triggered_stage = "3d"

                    if not triggered_stage:
                        continue

                    exists = conn.execute(
                        "SELECT 1 FROM subscription_notifications WHERE sub_code = ? AND stage = ?",
                        (sub_code, triggered_stage),
                    ).fetchone()
                    if exists:
                        continue

                    key_map = {"3d": "expiry_3d", "1d": "expiry_1d", "1h": "expiry_1h", "0d": "expiry_now"}
                    msg = self._p_tr(uid, key_map.get(triggered_stage, "expiry_1d"), plan_name=plan_name, expiry=exp_fmt)
                    try:
                        self.bot.send_message(uid, msg)
                        conn.execute(
                            "INSERT OR IGNORE INTO subscription_notifications (sub_code, user_id, stage, sent_at) VALUES (?, ?, ?, ?)",
                            (sub_code, uid, triggered_stage, now_iso),
                        )
                        sent_total += 1
                    except Exception:
                        pass
                conn.commit()
        return sent_total

    # ------------------ 15. Analytics & CSV Export ------------------
    def get_analytics(self, days: int | None = 30) -> dict:
        now_dt = utc_now()
        cutoff_iso = iso_utc(now_dt - timedelta(days=days)) if days is not None else None
        today_prefix = now_dt.astimezone(safe_zone(self.get_setting("timezone", "Asia/Dhaka"))).strftime("%Y-%m-%d")

        with self._connect() as conn:
            self._expire_due_subscriptions_tx(conn, now_dt)
            active_subs = conn.execute("SELECT COUNT(*) FROM premium_subscriptions WHERE status = 'ACTIVE'").fetchone()[0]
            expired_subs = conn.execute("SELECT COUNT(*) FROM premium_subscriptions WHERE status = 'EXPIRED'").fetchone()[0]
            pending_pay = conn.execute("SELECT COUNT(*) FROM premium_payments WHERE status = 'PENDING'").fetchone()[0]
            succ_pay = conn.execute("SELECT COUNT(*) FROM premium_payments WHERE status = 'APPROVED'").fetchone()[0]
            fail_pay = conn.execute("SELECT COUNT(*) FROM premium_payments WHERE status IN ('REJECTED', 'FAILED', 'TIMEOUT')").fetchone()[0]

            if cutoff_iso:
                gross_rev = conn.execute(
                    "SELECT COALESCE(SUM(amount_gross), 0.0) FROM premium_payments WHERE status = 'APPROVED' AND created_at >= ?",
                    (cutoff_iso,),
                ).fetchone()[0]
                net_rev = conn.execute(
                    "SELECT COALESCE(SUM(amount_net), 0.0) FROM premium_payments WHERE status = 'APPROVED' AND created_at >= ?",
                    (cutoff_iso,),
                ).fetchone()[0]
            else:
                gross_rev = conn.execute(
                    "SELECT COALESCE(SUM(amount_gross), 0.0) FROM premium_payments WHERE status = 'APPROVED'"
                ).fetchone()[0]
                net_rev = conn.execute(
                    "SELECT COALESCE(SUM(amount_net), 0.0) FROM premium_payments WHERE status = 'APPROVED'"
                ).fetchone()[0]

            daily_net = conn.execute(
                "SELECT COALESCE(SUM(amount_net), 0.0) FROM premium_payments WHERE status = 'APPROVED' AND created_at LIKE ?",
                (f"{today_prefix}%",),
            ).fetchone()[0]

            pop_row = conn.execute(
                """
                SELECT p.plan_code, COUNT(*) AS cnt
                FROM premium_payments pay
                JOIN premium_plans p ON pay.plan_id = p.id
                WHERE pay.status = 'APPROVED'
                GROUP BY p.plan_code ORDER BY cnt DESC LIMIT 1
                """
            ).fetchone()

            trials_total = conn.execute("SELECT COUNT(*) FROM subscription_trials").fetchone()[0]
            paid_from_trials = conn.execute(
                "SELECT COUNT(DISTINCT user_id) FROM premium_payments WHERE status = 'APPROVED' AND user_id IN (SELECT user_id FROM subscription_trials)"
            ).fetchone()[0]

        reg_users = len(self.members_loader())
        trial_conv = round((paid_from_trials / trials_total) * 100.0, 1) if trials_total > 0 else 0.0
        return {
            "total_registered_users": reg_users,
            "active_subscriptions": active_subs,
            "expired_subscriptions": expired_subs,
            "pending_payments": pending_pay,
            "successful_payments": succ_pay,
            "failed_payments": fail_pay,
            "gross_revenue": round(float(gross_rev), 2),
            "net_revenue": round(float(net_rev), 2),
            "daily_net_revenue": round(float(daily_net), 2),
            "most_popular_package": pop_row[0] if pop_row else "N/A",
            "trial_conversion_rate": trial_conv,
        }

    def export_report_csv(self) -> bytes:
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["Payment Code", "User ID", "Purpose", "Gross", "Discount", "Net", "Currency", "Status", "Tx Ref", "Created UTC"])
        with self._connect() as conn:
            for r in conn.execute(
                "SELECT payment_code, user_id, purpose, amount_gross, discount_amount, amount_net, currency, status, tx_reference, created_at FROM premium_payments ORDER BY id DESC"
            ).fetchall():
                writer.writerow(r)
        return buf.getvalue().encode("utf-8")

    def create_backup(self) -> str:
        os.makedirs(self.backup_dir, exist_ok=True)
        stamp = utc_now().strftime("%Y%m%d_%H%M%S")
        dest = os.path.join(self.backup_dir, f"backup_{stamp}_{os.path.basename(self.db_path)}")
        with self._db_lock:
            with sqlite3.connect(self.db_path, timeout=30) as src, sqlite3.connect(dest, timeout=30) as dst:
                src.backup(dst)
        return dest

    def restore_backup(self, backup_file_path: str, actor_id: int) -> None:
        if not self.is_bot_owner(actor_id):
            raise PermissionError("Only Bot Owner can restore backups.")
        if not os.path.isfile(backup_file_path):
            raise FileNotFoundError("Backup file not found.")
        with self._db_lock:
            shutil.copy2(backup_file_path, self.db_path)
            self.log_audit(actor_id, "RESTORE_BACKUP", None, os.path.basename(backup_file_path), None, self.db_path, "SUCCESS")

    # ------------------ User Membership View & Keyboards ------------------
    def format_user_membership_card(self, user_id: int) -> str:
        tz_name = self.get_setting("timezone", "Asia/Dhaka")
        limit, plan_name, status = self.get_effective_daily_limit(user_id)
        used = self.get_used_today(user_id)
        rem = max(0, limit - used)
        pct = round((used / limit) * 100.0, 1) if limit > 0 else 0.0

        sub = self.get_active_subscription(user_id) or self.get_latest_subscription(user_id)
        start_str = format_in_tz(sub.get("start_at") if sub else None, tz_name)
        exp_str = format_in_tz(sub.get("expires_at") if sub else None, tz_name)
        rem_days = "Unlimited"
        if sub and sub.get("expires_at"):
            exp_dt = parse_iso_utc(sub["expires_at"])
            if exp_dt:
                rem_days = str(max(0, int((exp_dt - utc_now()).total_seconds() // 86400)))

        return (
            "💎 **MY MEMBERSHIP**\n\n"
            f"• **Current Plan:** `{plan_name}`\n"
            f"• **Status:** `{status}`\n"
            f"• **Start Date:** `{start_str}`\n"
            f"• **Expiry Date:** `{exp_str}`\n"
            f"• **Remaining Days:** `{rem_days}`\n"
            f"• **Daily Usage:** `{used}` / `{limit}` (`{pct}%`)\n"
            f"• **Remaining Daily Quota:** `{rem}`"
        )

    def user_membership_keyboard(self) -> types.InlineKeyboardMarkup:
        kb = types.InlineKeyboardMarkup(row_width=2)
        kb.add(
            types.InlineKeyboardButton("💎 View Packages", callback_data="prem_user_plans"),
            types.InlineKeyboardButton("🚀 Upgrade Plan", callback_data="prem_user_upgrade"),
            types.InlineKeyboardButton("🔄 Renew Subscription", callback_data="prem_user_renew"),
            types.InlineKeyboardButton("📊 Usage History", callback_data="prem_user_usage_hist"),
            types.InlineKeyboardButton("📅 Subscription History", callback_data="prem_user_sub_hist"),
            types.InlineKeyboardButton("🎟 Redeem Promo Code", callback_data="prem_user_promo"),
            types.InlineKeyboardButton("🎁 Receive Gift", callback_data="prem_user_gift"),
            types.InlineKeyboardButton("👥 Referral Program", callback_data="prem_user_ref"),
            types.InlineKeyboardButton("🆓 Free Trial", callback_data="prem_user_trial"),
            types.InlineKeyboardButton("🛟 Premium Support", callback_data="prem_user_support"),
        )
        return kb

    def owner_dashboard_keyboard(self) -> types.InlineKeyboardMarkup:
        kb = types.InlineKeyboardMarkup(row_width=2)
        kb.add(
            types.InlineKeyboardButton("1. 💎 Package Management", callback_data="prem_owner_plans"),
            types.InlineKeyboardButton("2. 👥 Premium Members", callback_data="prem_owner_members"),
            types.InlineKeyboardButton("3. ➕ Give Premium", callback_data="prem_owner_give"),
            types.InlineKeyboardButton("4. ➖ Remove Premium", callback_data="prem_owner_revoke"),
            types.InlineKeyboardButton("5. ⏳ Extend Subscription", callback_data="prem_owner_extend"),
            types.InlineKeyboardButton("6. 🔄 Change User Plan", callback_data="prem_owner_change_plan"),
            types.InlineKeyboardButton("7. 💳 Payment Management", callback_data="prem_owner_payments"),
            types.InlineKeyboardButton("8. 🎟 Promo Code Management", callback_data="prem_owner_promos"),
            types.InlineKeyboardButton("9. 🎁 Gift Subscription", callback_data="prem_owner_gift"),
            types.InlineKeyboardButton("10. 👥 Referral Management", callback_data="prem_owner_refs"),
            types.InlineKeyboardButton("11. 📊 Revenue & Analytics", callback_data="prem_owner_analytics"),
            types.InlineKeyboardButton("12. 🔔 Expiry Notifications", callback_data="prem_owner_notify"),
            types.InlineKeyboardButton("13. ⚙️ Subscription Settings", callback_data="prem_owner_settings"),
            types.InlineKeyboardButton("14. 📜 Activity Logs", callback_data="prem_owner_logs"),
            types.InlineKeyboardButton("15. 📤 Export Reports", callback_data="prem_owner_export"),
            types.InlineKeyboardButton("16. 💾 Database Backup", callback_data="prem_owner_backup"),
            types.InlineKeyboardButton("17. 🔙 Back to Main Admin Panel", callback_data="prem_owner_back_admin"),
        )
        return kb

    # ------------------ Telegram Handlers Registration ------------------
    def register_handlers(self) -> None:
        @self.bot.message_handler(commands=["premium"])
        def _cmd_premium(message):
            uid = message.from_user.id
            if not self.is_bot_owner(uid):
                self.bot.send_message(message.chat.id, self._p_tr(uid, "owner_denied"))
                return
            self.send_owner_dashboard(message.chat.id, uid)

        @self.bot.message_handler(commands=["membership"])
        def _cmd_membership(message):
            uid = message.from_user.id
            self.send_user_membership(message.chat.id, uid)

        @self.bot.message_handler(
            func=lambda m: (m.text or "").strip() in {
                "💎 My Membership", "💎 আমার মেম্বারশিপ", "💎 عضويتي", "💎 میری رکنیت",
            }
        )
        def _btn_my_membership(message):
            self.send_user_membership(message.chat.id, message.from_user.id)

        @self.bot.message_handler(
            func=lambda m: (m.text or "").strip() == "👑 Premium Management"
        )
        def _btn_owner_prem(message):
            uid = message.from_user.id
            if not self.is_bot_owner(uid):
                self.bot.send_message(message.chat.id, self._p_tr(uid, "owner_denied"))
                return
            self.send_owner_dashboard(message.chat.id, uid)

        @self.bot.callback_query_handler(func=lambda c: (c.data or "").startswith("prem_owner_"))
        def _cb_owner(call):
            uid = call.from_user.id
            if not self.is_bot_owner(uid):
                self.bot.answer_callback_query(call.id, self._p_tr(uid, "owner_denied"), show_alert=True)
                return
            self._handle_owner_callback(call)

        @self.bot.callback_query_handler(func=lambda c: (c.data or "").startswith("prem_user_"))
        def _cb_user(call):
            self._handle_user_callback(call)

        @self.bot.message_handler(func=lambda m: m.from_user.id in self._owner_flows)
        def _msg_owner_flow(message):
            uid = message.from_user.id
            if not self.is_bot_owner(uid):
                self._owner_flows.pop(uid, None)
                self.bot.send_message(message.chat.id, self._p_tr(uid, "owner_denied"))
                return
            self._process_owner_flow_step(message)

        @self.bot.message_handler(func=lambda m: m.from_user.id in self._user_flows)
        def _msg_user_flow(message):
            self._process_user_flow_step(message)

    def send_owner_dashboard(self, chat_id: int, actor_id: int) -> None:
        if not self.is_bot_owner(actor_id):
            self.bot.send_message(chat_id, self._p_tr(actor_id, "owner_denied"))
            return
        stats = self.get_analytics(days=30)
        text = (
            "👑 **PREMIUM MANAGEMENT DASHBOARD (OWNER ONLY)**\n\n"
            f"• Active Subscriptions: `{stats['active_subscriptions']}`\n"
            f"• Pending Payments: `{stats['pending_payments']}`\n"
            f"• 30d Gross / Net: `{stats['gross_revenue']}` / `{stats['net_revenue']}`\n"
            f"• Billing Point: `{self.get_setting('billing_point')}` | TZ: `{self.get_setting('timezone')}`"
        )
        self.bot.send_message(chat_id, text, parse_mode="Markdown", reply_markup=self.owner_dashboard_keyboard())

    def send_user_membership(self, chat_id: int, user_id: int) -> None:
        self.bot.send_message(
            chat_id,
            self.format_user_membership_card(user_id),
            parse_mode="Markdown",
            reply_markup=self.user_membership_keyboard(),
        )

    def _handle_owner_callback(self, call: types.CallbackQuery) -> None:
        uid = call.from_user.id
        cid = call.message.chat.id
        data = call.data

        if data == "prem_owner_back_admin":
            self._owner_flows.pop(uid, None)
            self.bot.answer_callback_query(call.id)
            if callable(self.main_admin_panel_opener):
                self.main_admin_panel_opener(cid, uid)
            return

        if data == "prem_owner_plans":
            plans = self.list_plans(include_inactive=True)
            lines = ["💎 **Package Management**\n"]
            kb = types.InlineKeyboardMarkup(row_width=1)
            for p in plans:
                dur = f"{p['duration_days']}d" if p["duration_days"] is not None else "Unlimited"
                lines.append(f"• `{p['plan_code']}` ({p['name']}) — `{p['price']} {p['currency']}` | `{p['daily_limit']}/day` | `{dur}` | `{p['status']}`")
                kb.add(
                    types.InlineKeyboardButton(
                        f"✏️ Toggle/Edit {p['plan_code']}",
                        callback_data=f"prem_owner_plan_toggle_{p['id']}",
                    )
                )
            kb.add(
                types.InlineKeyboardButton("➕ Create New Package", callback_data="prem_owner_plan_create"),
                types.InlineKeyboardButton("🔙 Dashboard", callback_data="prem_owner_home"),
            )
            self.bot.edit_message_text("\n".join(lines), cid, call.message.message_id, parse_mode="Markdown", reply_markup=kb)
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_home":
            self._owner_flows.pop(uid, None)
            stats = self.get_analytics(days=30)
            text = (
                "👑 **PREMIUM MANAGEMENT DASHBOARD (OWNER ONLY)**\n\n"
                f"• Active Subscriptions: `{stats['active_subscriptions']}`\n"
                f"• Pending Payments: `{stats['pending_payments']}`\n"
                f"• 30d Gross / Net: `{stats['gross_revenue']}` / `{stats['net_revenue']}`"
            )
            self.bot.edit_message_text(text, cid, call.message.message_id, parse_mode="Markdown", reply_markup=self.owner_dashboard_keyboard())
            self.bot.answer_callback_query(call.id)
            return

        if data.startswith("prem_owner_plan_toggle_"):
            pid = int(data.split("_")[-1])
            plan = self.get_plan(plan_id=pid)
            if plan:
                new_st = "INACTIVE" if plan["status"] == "ACTIVE" else "ACTIVE"
                self.update_plan(uid, pid, {"status": new_st})
                self.bot.answer_callback_query(call.id, f"{plan['plan_code']} -> {new_st}")
            call.data = "prem_owner_plans"
            self._handle_owner_callback(call)
            return

        if data == "prem_owner_plan_create":
            self._owner_flows[uid] = {"flow": "CREATE_PLAN", "step": 1, "data": {}}
            self.bot.send_message(cid, "Step 1/6: Enter **Package Name** (or `cancel`):", parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_plan_confirm":
            flow = self._owner_flows.pop(uid, None)
            if flow and flow.get("flow") == "CREATE_PLAN":
                d = flow["data"]
                plan = self.create_plan(
                    actor_id=uid,
                    name=d["name"],
                    price=d["price"],
                    currency=d["currency"],
                    duration_days=d["duration_days"],
                    daily_limit=d["daily_limit"],
                    priority=d["priority"],
                    features=d["features"],
                )
                self.bot.send_message(cid, f"✅ Package `{plan['plan_code']}` saved to SQLite!", parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_members":
            with self._connect() as conn:
                rows = conn.execute(
                    "SELECT user_id, plan_snapshot_json, status, expires_at FROM premium_subscriptions WHERE status = 'ACTIVE' ORDER BY id DESC LIMIT 25"
                ).fetchall()
            lines = ["👥 **Active Premium Members (Latest 25)**\n"]
            for r_uid, s_json, st, exp in rows:
                snap = json.loads(s_json or "{}")
                lines.append(f"• `{r_uid}` — `{snap.get('plan_code', 'PLAN')}` ({st}) | Exp: `{format_in_tz(exp, self.get_setting('timezone'))}`")
            self.bot.send_message(cid, "\n".join(lines) if len(lines) > 1 else "No active subscriptions.", parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data in {"prem_owner_give", "prem_owner_change_plan"}:
            plans = self.list_plans(include_inactive=False)
            p_list = ", ".join(p["plan_code"] for p in plans)
            self._owner_flows[uid] = {"flow": "GIVE_PREMIUM", "step": 1, "data": {}}
            self.bot.send_message(
                cid,
                f"Enter `<user_id> <plan_code> [days]` (Available plans: `{p_list}`):",
                parse_mode="Markdown",
            )
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_revoke":
            self._owner_flows[uid] = {"flow": "REVOKE_PREMIUM", "step": 1, "data": {}}
            self.bot.send_message(cid, "Enter `<user_id>` to revoke premium back to FREE:")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_extend":
            self._owner_flows[uid] = {"flow": "EXTEND_SUB", "step": 1, "data": {}}
            self.bot.send_message(cid, "Enter `<user_id> <days>` to extend subscription:")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_payments":
            with self._connect() as conn:
                rows = conn.execute(
                    "SELECT payment_code, user_id, amount_net, currency, tx_reference FROM premium_payments WHERE status = 'PENDING' ORDER BY id DESC LIMIT 15"
                ).fetchall()
            if not rows:
                self.bot.send_message(cid, "💳 No pending payments.")
                self.bot.answer_callback_query(call.id)
                return
            for p_code, p_uid, amt, curr, tx_ref in rows:
                kb = types.InlineKeyboardMarkup(row_width=2)
                kb.add(
                    types.InlineKeyboardButton("✅ Approve", callback_data=f"prem_owner_pay_app_{p_code}"),
                    types.InlineKeyboardButton("❌ Reject", callback_data=f"prem_owner_pay_rej_{p_code}"),
                )
                self.bot.send_message(
                    cid,
                    f"💳 `{p_code}` | User `{p_uid}` | `{amt} {curr}` | Ref: `{tx_ref}`",
                    parse_mode="Markdown",
                    reply_markup=kb,
                )
            self.bot.answer_callback_query(call.id)
            return

        if data.startswith("prem_owner_pay_app_"):
            p_code = data.replace("prem_owner_pay_app_", "", 1)
            ok, msg = self.approve_payment(p_code, uid)
            self.bot.answer_callback_query(call.id, msg, show_alert=True)
            return

        if data.startswith("prem_owner_pay_rej_"):
            p_code = data.replace("prem_owner_pay_rej_", "", 1)
            ok, msg = self.reject_or_refund_payment(p_code, uid, "REJECTED")
            self.bot.answer_callback_query(call.id, msg, show_alert=True)
            return

        if data == "prem_owner_promos":
            self._owner_flows[uid] = {"flow": "CREATE_PROMO", "step": 1, "data": {}}
            self.bot.send_message(
                cid,
                "Enter promo as `<CODE> <PERCENT|FIXED|BONUS_DAYS|FREE_TRIAL> <VALUE> <MAX_USES> [PLAN_CODE]`\nExample: `GOLD20 PERCENT 20 100 GOLD`",
                parse_mode="Markdown",
            )
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_gift":
            self._owner_flows[uid] = {"flow": "CREATE_GIFT", "step": 1, "data": {}}
            self.bot.send_message(cid, "Enter free gift as `<recipient_user_id> <plan_code> <days>`:")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_refs":
            with self._connect() as conn:
                rows = conn.execute("SELECT user_id, ref_code, qualified_count, reward_days_earned FROM referral_codes ORDER BY qualified_count DESC LIMIT 15").fetchall()
            lines = ["👥 **Top Referrers**\n"] + [f"• `{r[0]}` (`{r[1]}`): {r[2]} qualified | {r[3]} days earned" for r in rows]
            self.bot.send_message(cid, "\n".join(lines), parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_analytics":
            s = self.get_analytics(days=30)
            msg = (
                "📊 **Revenue & Analytics (Last 30 Days)**\n\n"
                f"• Registered Users: `{s['total_registered_users']}`\n"
                f"• Active Subscriptions: `{s['active_subscriptions']}`\n"
                f"• Expired Subscriptions: `{s['expired_subscriptions']}`\n"
                f"• Pending / Approved / Failed Payments: `{s['pending_payments']}` / `{s['successful_payments']}` / `{s['failed_payments']}`\n"
                f"• Gross Revenue: `{s['gross_revenue']}`\n"
                f"• Net Revenue: `{s['net_revenue']}`\n"
                f"• Today Net Revenue: `{s['daily_net_revenue']}`\n"
                f"• Most Popular Package: `{s['most_popular_package']}`\n"
                f"• Trial Conversion Rate: `{s['trial_conversion_rate']}%`"
            )
            self.bot.send_message(cid, msg, parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_notify":
            sent = self.run_expiry_notification_pass()
            self.bot.answer_callback_query(call.id, f"Expiry check ran. Sent: {sent}", show_alert=True)
            return

        if data == "prem_owner_settings":
            self._owner_flows[uid] = {"flow": "SET_SETTING", "step": 1, "data": {}}
            self.bot.send_message(
                cid,
                "⚙️ Enter `<key> <value>`\nKeys: `timezone`, `billing_point` (`on_otp_verified` / `on_phone_submit`), `proration_enabled`, `referral_required_count`, `referral_reward_days`, `trial_enabled`",
                parse_mode="Markdown",
            )
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_logs":
            with self._connect() as conn:
                rows = conn.execute("SELECT actor_id, action_type, target_user_id, related_ref, result, created_at FROM subscription_audit_logs ORDER BY id DESC LIMIT 15").fetchall()
            lines = ["📜 **Audit Logs (Latest 15)**\n"] + [f"• `{r[5][:19]}` `{r[1]}` actor=`{r[0]}` target=`{r[2]}` ref=`{r[3]}` [{r[4]}]" for r in rows]
            self.bot.send_message(cid, "\n".join(lines) if len(lines) > 1 else "No audit logs.", parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_owner_export":
            raw = self.export_report_csv()
            doc = io.BytesIO(raw)
            doc.name = f"premium_payments_{utc_now().strftime('%Y%m%d')}.csv"
            self.bot.send_document(cid, doc)
            self.bot.answer_callback_query(call.id, "CSV exported")
            return

        if data == "prem_owner_backup":
            path = self.create_backup()
            self.log_audit(uid, "BACKUP_DB", None, os.path.basename(path), None, path, "SUCCESS")
            with open(path, "rb") as f:
                self.bot.send_document(cid, f, visible_file_name=os.path.basename(path))
            self.bot.answer_callback_query(call.id, "Backup created")
            return

        self.bot.answer_callback_query(call.id)

    def _process_owner_flow_step(self, message: types.Message) -> None:
        uid = message.from_user.id
        cid = message.chat.id
        text = (message.text or "").strip()
        flow = self._owner_flows.get(uid)
        if not flow:
            return

        if text.lower() in {"cancel", "/cancel", "❌ cancel"}:
            self._owner_flows.pop(uid, None)
            self.bot.send_message(cid, "🚫 Cancelled.")
            return

        fname = flow["flow"]
        d = flow["data"]

        if fname == "CREATE_PLAN":
            step = flow["step"]
            if step == 1:
                d["name"] = text
                flow["step"] = 2
                self.bot.send_message(cid, "Step 2/6: Enter **Price** (e.g. `15` or `0`):", parse_mode="Markdown")
            elif step == 2:
                d["price"] = float(text)
                flow["step"] = 3
                self.bot.send_message(cid, "Step 3/6: Enter **Currency** (e.g. `USD`, `BDT`, `AED`, `SAR`):", parse_mode="Markdown")
            elif step == 3:
                d["currency"] = text.upper()
                flow["step"] = 4
                self.bot.send_message(cid, "Step 4/6: Enter **Duration in days** (or `unlimited`):", parse_mode="Markdown")
            elif step == 4:
                d["duration_days"] = None if text.lower() in {"unlimited", "none", "0"} else int(text)
                flow["step"] = 5
                self.bot.send_message(cid, "Step 5/6: Enter **Daily Usage Limit** (e.g. `50`):", parse_mode="Markdown")
            elif step == 5:
                d["daily_limit"] = int(text)
                flow["step"] = 6
                self.bot.send_message(cid, "Step 6/6: Enter **Priority, Features (comma-separated)** e.g. `25, Fast OTP, Priority`:")
            elif step == 6:
                parts = [x.strip() for x in text.split(",", 1)]
                d["priority"] = int(parts[0]) if parts[0].isdigit() else 25
                d["features"] = [f.strip() for f in parts[1].split(",") if f.strip()] if len(parts) > 1 else []
                kb = types.InlineKeyboardMarkup(row_width=2)
                kb.add(
                    types.InlineKeyboardButton("✅ Confirm & Save", callback_data="prem_owner_plan_confirm"),
                    types.InlineKeyboardButton("❌ Cancel", callback_data="prem_owner_home"),
                )
                self.bot.send_message(
                    cid,
                    f"📋 **Package Preview**\n• Name: `{d['name']}`\n• Price: `{d['price']} {d['currency']}`\n• Duration: `{d['duration_days']}`\n• Daily Limit: `{d['daily_limit']}`\n• Priority: `{d['priority']}`\n• Features: `{', '.join(d['features'])}`",
                    parse_mode="Markdown",
                    reply_markup=kb,
                )
            return

        self._owner_flows.pop(uid, None)
        try:
            parts = text.split()
            if fname == "GIVE_PREMIUM":
                target_uid = int(parts[0])
                p_code = parts[1].upper()
                days = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
                sub = self.grant_or_set_subscription(target_uid, p_code, duration_days_override=days, actor_id=uid)
                self.bot.send_message(cid, f"✅ Granted `{p_code}` to `{target_uid}` (`{sub['sub_code']}`).", parse_mode="Markdown")
            elif fname == "REVOKE_PREMIUM":
                target_uid = int(parts[0])
                self.revoke_to_free(target_uid, uid)
                self.bot.send_message(cid, f"✅ Revoked `{target_uid}` back to FREE.", parse_mode="Markdown")
            elif fname == "EXTEND_SUB":
                target_uid = int(parts[0])
                days = int(parts[1])
                sub = self.extend_subscription(target_uid, days, actor_id=uid)
                self.bot.send_message(cid, f"✅ Extended `{target_uid}` by `{days}` days. New expiry: `{sub['expires_at']}`.", parse_mode="Markdown")
            elif fname == "CREATE_PROMO":
                p_code = parts[0].upper()
                dtype = parts[1].upper()
                val = float(parts[2])
                max_u = int(parts[3])
                app_p = parts[4].upper() if len(parts) > 4 else None
                self.create_promo_code(uid, p_code, dtype, val, applicable_plan_code=app_p, max_uses=max_u)
                self.bot.send_message(cid, f"✅ Promo `{p_code}` created.", parse_mode="Markdown")
            elif fname == "CREATE_GIFT":
                rec_uid = int(parts[0])
                p_code = parts[1].upper()
                days = int(parts[2])
                g = self.grant_free_gift(uid, rec_uid, p_code, days)
                self.bot.send_message(cid, f"✅ Gift `{g['gift_code']}` created for `{rec_uid}`.", parse_mode="Markdown")
            elif fname == "SET_SETTING":
                key = parts[0]
                val = " ".join(parts[1:])
                self.set_setting(key, val, uid)
                self.bot.send_message(cid, f"✅ Setting `{key}` updated to `{val}`.", parse_mode="Markdown")
        except Exception as exc:
            self.bot.send_message(cid, f"❌ Error: `{exc}`", parse_mode="Markdown")

    def _handle_user_callback(self, call: types.CallbackQuery) -> None:
        uid = call.from_user.id
        cid = call.message.chat.id
        data = call.data

        if data in {"prem_user_plans", "prem_user_upgrade", "prem_user_renew"}:
            plans = self.list_plans(include_inactive=False)
            lines = ["💎 **Available Membership Packages**\n"]
            kb = types.InlineKeyboardMarkup(row_width=1)
            for p in plans:
                dur = f"{p['duration_days']} days" if p["duration_days"] is not None else "Unlimited"
                lines.append(f"• **{p['name']}** (`{p['plan_code']}`) — `{p['price']} {p['currency']}` | `{p['daily_limit']} ops/day` | `{dur}`")
                if float(p["price"]) > 0:
                    kb.add(types.InlineKeyboardButton(f"💳 Pay for {p['name']} ({p['price']} {p['currency']})", callback_data=f"prem_user_buy_{p['plan_code']}"))
            self.bot.send_message(cid, "\n".join(lines), parse_mode="Markdown", reply_markup=kb)
            self.bot.answer_callback_query(call.id)
            return

        if data.startswith("prem_user_buy_"):
            p_code = data.replace("prem_user_buy_", "", 1)
            quote = self.calculate_upgrade_quote(uid, p_code)
            methods = self.get_setting("manual_payment_methods", "bKash,Nagad,Binance Pay")
            instr = self.get_setting("manual_payment_instructions", "")
            self._user_flows[uid] = {"flow": "MANUAL_PAY", "plan_code": p_code}
            self.bot.send_message(
                cid,
                f"💳 **Checkout: {quote['target_plan']['name']}**\n"
                f"• Gross Price: `{quote['gross_price']} {quote['currency']}`\n"
                f"• Proration Credit: `-{quote['proration_credit']} {quote['currency']}`\n"
                f"• Net Payable: **`{quote['net_price']} {quote['currency']}`**\n"
                f"• Methods: `{methods}`\n"
                f"• Instructions: {instr}\n\n"
                "Reply as: `<method> | <transaction_id> | <proof_note> | [optional_promo_code]`",
                parse_mode="Markdown",
            )
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_user_usage_hist":
            with self._connect() as conn:
                rows = conn.execute("SELECT operation_type, billing_point, units, created_at FROM subscription_usage WHERE user_id = ? ORDER BY id DESC LIMIT 15", (uid,)).fetchall()
            lines = ["📊 **Your Usage History (Latest 15)**\n"] + [f"• `{r[3][:19]}` `{r[0]}` ({r[1]}) x{r[2]}" for r in rows]
            self.bot.send_message(cid, "\n".join(lines) if len(lines) > 1 else "No usage records yet.", parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_user_sub_hist":
            with self._connect() as conn:
                rows = conn.execute("SELECT sub_code, action, new_plan_code, new_status, expires_at, created_at FROM subscription_history WHERE user_id = ? ORDER BY id DESC LIMIT 15", (uid,)).fetchall()
            lines = ["📅 **Your Subscription History**\n"] + [f"• `{r[5][:19]}` `{r[1]}` plan=`{r[2]}` status=`{r[3]}` exp=`{format_in_tz(r[4], self.get_setting('timezone'))}`" for r in rows]
            self.bot.send_message(cid, "\n".join(lines) if len(lines) > 1 else "No subscription history.", parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_user_promo":
            self._user_flows[uid] = {"flow": "REDEEM_PROMO"}
            self.bot.send_message(cid, "🎟 Enter your **Promo Code**:", parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_user_gift":
            self._user_flows[uid] = {"flow": "REDEEM_GIFT"}
            self.bot.send_message(cid, "🎁 Enter your **Gift Code** (e.g. `GIFT-XXXX`):", parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_user_ref":
            code = self.get_or_create_referral_code(uid)
            req_c = self.get_setting("referral_required_count", "5")
            rew_d = self.get_setting("referral_reward_days", "3")
            with self._connect() as conn:
                r = conn.execute("SELECT qualified_count, reward_days_earned FROM referral_codes WHERE user_id = ?", (uid,)).fetchone()
            q_cnt = r[0] if r else 0
            e_days = r[1] if r else 0
            self.bot.send_message(
                cid,
                f"👥 **Referral Program**\n"
                f"• Your Referral Code: `{code}`\n"
                f"• Qualified Referrals: `{q_cnt}` | Reward Days Earned: `{e_days}`\n"
                f"• Rule: Refer `{req_c}` qualified users -> Earn `{rew_d}` Premium Days.",
                parse_mode="Markdown",
            )
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_user_trial":
            ok, msg = self.start_free_trial(uid)
            self.bot.send_message(cid, ("✅ " if ok else "⚠️ ") + msg, parse_mode="Markdown")
            self.bot.answer_callback_query(call.id)
            return

        if data == "prem_user_support":
            self.bot.answer_callback_query(call.id)
            if callable(self.support_panel_opener):
                self.support_panel_opener(cid, uid)
            else:
                self.bot.send_message(cid, "🛟 Contact bot support.")
            return

        self.bot.answer_callback_query(call.id)

    def _process_user_flow_step(self, message: types.Message) -> None:
        uid = message.from_user.id
        cid = message.chat.id
        text = (message.text or "").strip()
        flow = self._user_flows.pop(uid, None)
        if not flow:
            return

        if text.lower() in {"cancel", "/cancel", "❌ cancel"}:
            self.bot.send_message(cid, "🚫 Cancelled.")
            return

        fname = flow["flow"]
        try:
            if fname == "MANUAL_PAY":
                parts = [p.strip() for p in text.split("|")]
                if len(parts) < 3:
                    self.bot.send_message(cid, "⚠️ Format: `<method> | <tx_id> | <proof_note> | [promo]`")
                    return
                method, tx_id, proof = parts[0], parts[1], parts[2]
                promo = parts[3] if len(parts) > 3 and parts[3] else None
                pay = self.create_manual_payment(uid, flow["plan_code"], method, tx_id, proof, promo_code=promo)
                self.bot.send_message(cid, f"✅ Payment request `{pay['payment_code']}` submitted for Owner review.", parse_mode="Markdown")
            elif fname == "REDEEM_PROMO":
                ok, msg = self.redeem_promo_code(uid, text)
                self.bot.send_message(cid, ("✅ " if ok else "⚠️ ") + msg, parse_mode="Markdown")
            elif fname == "REDEEM_GIFT":
                ok, msg = self.redeem_gift(uid, text)
                self.bot.send_message(cid, ("✅ " if ok else "⚠️ ") + msg, parse_mode="Markdown")
        except Exception as exc:
            self.bot.send_message(cid, f"❌ `{exc}`", parse_mode="Markdown")