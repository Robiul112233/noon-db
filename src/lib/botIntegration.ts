import fs from 'node:fs';
import path from 'node:path';

export interface IntegrationSnippet {
  id: string;
  title: string;
  description: string;
  code: string;
}

export function getIntegrationCheckpoints(): IntegrationSnippet[] {
  return [
    {
      id: 'init',
      title: '1. Instantiate PremiumManager on Shared SQLite DB',
      description:
        'Connects PremiumManager to sub_admin_permissions.db using ADMIN_IDS (6864515052) as strict Owner IDs, isolated from Sub-Admins and Sub-Owners (placed after helper definitions, before register_handlers).',
      code: `from premium_system import PremiumManager

premium_manager = PremiumManager(
    bot=bot,
    db_path=PERMISSIONS_DB,
    owner_ids=ADMIN_IDS,
    lang_getter=get_user_language,
    member_details_loader=lambda: load_member_details(),
    members_loader=lambda: load_ids(MEMBERS_FILE),
    main_admin_panel_opener=lambda cid, uid: bot.send_message(
        cid, "🎛️ Admin Control Panel", reply_markup=admin_keyboard(uid)
    ),
    support_panel_opener=_open_support_from_premium,
)`,
    },
    {
      id: 'keyboard',
      title: '2. Owner-Only Keyboard & Member Membership Button',
      description:
        'Exposes "💎 My Membership" to all users (localized) and "👑 Premium Management" strictly when premium_manager.is_bot_owner(user_id) is True.',
      code: `def get_user_keyboard(user_id=None):
    markup = get_main_keyboard(user_id)
    if user_id is not None:
        markup.add(types.KeyboardButton(premium_manager._p_tr(user_id, "member_menu_btn")))
    if user_id is not None and is_admin(user_id):
        markup.add(types.KeyboardButton("👑 Admin Control"))
    if user_id is not None and is_primary_admin(user_id):
        markup.add(types.KeyboardButton("🛡️ Owner Control"))
    if user_id is not None and premium_manager.is_bot_owner(user_id):
        markup.add(types.KeyboardButton("👑 Premium Management"))
    return markup`,
    },
    {
      id: 'quota',
      title: '3. Atomic Daily Quota Gate & Configurable Billing Point',
      description:
        'Checks remaining daily quota before starting Selenium and atomically deducts 1 unit either on_phone_submit or on_otp_verified, triggering referral rewards.',
      code: `# Before starting automation in process_phone_and_run():
billing_point = premium_manager.get_setting("billing_point", "on_otp_verified")
if billing_point == "on_phone_submit":
    allowed, denial_msg = premium_manager.consume_quota_atomic(
        user_id, operation_type="otp_phone_submit", units=1, meta={"phone": user_input}
    )
    if not allowed:
        bot.send_message(message.chat.id, denial_msg, reply_markup=premium_manager.user_membership_keyboard())
        return
else:
    eff_limit, plan_name, _ = premium_manager.get_effective_daily_limit(user_id)
    used_today = premium_manager.get_used_today(user_id)
    if not premium_manager.is_bot_owner(user_id) and used_today >= eff_limit:
        bot.send_message(
            message.chat.id,
            premium_manager._p_tr(
                user_id, "quota_exceeded",
                plan_name=plan_name, daily_limit=eff_limit,
                used_today=used_today, remaining=max(0, eff_limit - used_today),
            ),
            reply_markup=premium_manager.user_membership_keyboard(),
        )
        return

# Inside run_noon_automation() after phone_verification_succeeded = True:
if premium_manager.get_setting("billing_point", "on_otp_verified") == "on_otp_verified":
    premium_manager.consume_quota_atomic(chat_id, operation_type="otp_verified", units=1)
premium_manager.record_qualifying_referral_event(chat_id)`,
    },
    {
      id: 'handlers',
      title: '4. Handler Registration Order & Expiry Notifier Startup',
      description:
        'Crucial fix: registers premium_manager.register_handlers() BEFORE the catch-all @bot.callback_query_handler(func=lambda call: True) so prem_owner_* and prem_user_* callbacks are never swallowed.',
      code: `# Register BEFORE handle_inline_callback catch-all:
premium_manager.register_handlers()

# Start background expiry warning thread (3d, 1d, 1h, 0d) before polling:
premium_manager.start_expiry_notifier(interval_seconds=300)
bot.infinity_polling()`,
    },
    {
      id: 'dual-payments',
      title: '5. Dual-Mode Payments (Automatic API + Manual Methods)',
      description:
        'Synchronizes enabled payment_gateways & manual_payment_methods from SQLite and verifies Automatic API checkout sessions server-side via /api/payments/webhook/<GATEWAY> before granting membership.',
      code: `# Server-side Express/Webhook verification settles SQLite payments atomically:
# - POST /api/payments/webhook/STRIPE   (HMAC-SHA256 Stripe-Signature verified)
# - POST /api/payments/webhook/SSLCOMMERZ (validationserverAPI.php server check)
# - Manual payment methods configured in manual_payment_methods table
#   (Owner can Enable/Disable, Edit instructions, Request Info, or Refund)
# Never activate subscriptions from return URLs or screenshots alone.`,
    },
    {
      id: 'pg-vault',
      title: '6. PostgreSQL Project & DB Vault (psycopg2)',
      description:
        'Saves every project source file, runtime .txt file, and sub_admin_permissions.db into PostgreSQL via psycopg2 using DATABASE_URL so files are never lost.',
      code: `# Set DATABASE_URL in environment (never hardcode secrets in code):
# python3 pg_vault_sync.py backup
# python3 pg_vault_sync.py restore --snapshot latest --out ./restored`,
    },
  ];
}

export function buildPgVaultSyncPy(): string {
  return `import argparse
import base64
import hashlib
import json
import os
import sqlite3
import tempfile
from datetime import datetime, timezone
import psycopg2
from psycopg2.extras import RealDictCursor

IGNORED_DIRS = {
    "node_modules",
    "dist",
    ".git",
    "__pycache__",
    ".venv",
    "venv",
    ".playwright-cli",
}
IGNORED_FILES = {".env", ".env.local", ".env.production", ".DS_Store"}
TEXT_EXTS = {
    ".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json",
    ".css", ".html", ".md", ".txt", ".yml", ".yaml", ".sql", ".sh", ".example",
}


def get_dsn() -> str:
    dsn = (os.environ.get("DATABASE_URL") or os.environ.get("NEON_DATABASE_URL") or "").strip()
    if not dsn:
        raise RuntimeError(
            "DATABASE_URL environment variable is required. Example: export DATABASE_URL='postgresql://...'"
        )
    return dsn


def ensure_schema(conn) -> None:
    with conn.cursor() as cur:
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS project_snapshots (
                id SERIAL PRIMARY KEY,
                snapshot_code TEXT UNIQUE NOT NULL,
                label TEXT NOT NULL,
                total_files INTEGER NOT NULL,
                total_bytes BIGINT NOT NULL,
                created_by_actor BIGINT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );

            CREATE TABLE IF NOT EXISTS project_files (
                id SERIAL PRIMARY KEY,
                snapshot_id INTEGER NOT NULL REFERENCES project_snapshots(id) ON DELETE CASCADE,
                file_path TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                sha256 TEXT NOT NULL,
                is_binary BOOLEAN NOT NULL DEFAULT FALSE,
                content_text TEXT,
                content_base64 TEXT,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                UNIQUE(snapshot_id, file_path)
            );

            CREATE TABLE IF NOT EXISTS premium_vault_backups (
                id SERIAL PRIMARY KEY,
                backup_code TEXT UNIQUE NOT NULL,
                source_db TEXT NOT NULL,
                sha256 TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                db_base64 TEXT NOT NULL,
                summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            """
        )
    conn.commit()


def is_text_blob(rel_path: str, data: bytes) -> bool:
    ext = os.path.splitext(rel_path)[1].lower()
    if ext in TEXT_EXTS:
        return True
    return b"\\x00" not in data[:4096]


def collect_project_files(root_dir: str) -> list[dict]:
    root_abs = os.path.abspath(root_dir)
    collected = []
    for current_dir, dirnames, filenames in os.walk(root_abs):
        dirnames[:] = sorted(d for d in dirnames if d not in IGNORED_DIRS)
        for fname in sorted(filenames):
            if fname in IGNORED_FILES or fname.endswith((".db-wal", ".db-shm")):
                continue
            full_path = os.path.abspath(os.path.join(current_dir, fname))
            if not full_path.startswith(root_abs + os.sep):
                continue
            if os.path.getsize(full_path) > 5 * 1024 * 1024:
                continue
            rel_path = os.path.relpath(full_path, root_abs).replace(os.sep, "/")
            with open(full_path, "rb") as f:
                raw = f.read()
            sha = hashlib.sha256(raw).hexdigest()
            text_mode = is_text_blob(rel_path, raw)
            collected.append({
                "file_path": rel_path,
                "size_bytes": len(raw),
                "sha256": sha,
                "is_binary": not text_mode,
                "content_text": raw.decode("utf-8", errors="replace") if text_mode else None,
                "content_base64": None if text_mode else base64.b64encode(raw).decode("ascii"),
            })
    return collected


def backup_to_postgres(root_dir: str, label: str = "Python psycopg2 Snapshot", db_path: str = "sub_admin_permissions.db") -> dict:
    dsn = get_dsn()
    files = collect_project_files(root_dir)
    total_bytes = sum(f["size_bytes"] for f in files)
    snap_code = f"SNAP-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}"

    conn = psycopg2.connect(dsn)
    try:
        ensure_schema(conn)
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """
                INSERT INTO project_snapshots (snapshot_code, label, total_files, total_bytes, created_by_actor)
                VALUES (%s, %s, %s, %s, %s)
                RETURNING id, snapshot_code, total_files, total_bytes
                """,
                (snap_code, label, len(files), total_bytes, 6864515052),
            )
            snap = dict(cur.fetchone())
            for item in files:
                cur.execute(
                    """
                    INSERT INTO project_files (snapshot_id, file_path, size_bytes, sha256, is_binary, content_text, content_base64)
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        snap["id"],
                        item["file_path"],
                        item["size_bytes"],
                        item["sha256"],
                        item["is_binary"],
                        item["content_text"],
                        item["content_base64"],
                    ),
                )

            if os.path.exists(db_path):
                with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tmp:
                    tmp_path = tmp.name
                try:
                    src_conn = sqlite3.connect(db_path)
                    dst_conn = sqlite3.connect(tmp_path)
                    src_conn.backup(dst_conn)
                    dst_conn.close()
                    src_conn.close()
                    with open(tmp_path, "rb") as f:
                        db_raw = f.read()
                finally:
                    if os.path.exists(tmp_path):
                        os.remove(tmp_path)

                db_sha = hashlib.sha256(db_raw).hexdigest()
                backup_code = f"DB-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}"
                cur.execute(
                    """
                    INSERT INTO premium_vault_backups (backup_code, source_db, sha256, size_bytes, db_base64, summary_json)
                    VALUES (%s, %s, %s, %s, %s, %s::jsonb)
                    """,
                    (
                        backup_code,
                        os.path.basename(db_path),
                        db_sha,
                        len(db_raw),
                        base64.b64encode(db_raw).decode("ascii"),
                        json.dumps({"source": "psycopg2_cli", "files_saved": len(files)}),
                    ),
                )
        conn.commit()
        return snap
    finally:
        conn.close()


def restore_from_postgres(snapshot: str, out_dir: str) -> int:
    dsn = get_dsn()
    out_abs = os.path.abspath(out_dir)
    os.makedirs(out_abs, exist_ok=True)
    conn = psycopg2.connect(dsn)
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            if snapshot == "latest":
                cur.execute("SELECT id, snapshot_code FROM project_snapshots ORDER BY id DESC LIMIT 1")
            else:
                cur.execute("SELECT id, snapshot_code FROM project_snapshots WHERE snapshot_code = %s", (snapshot,))
            row = cur.fetchone()
            if not row:
                raise RuntimeError(f"Snapshot '{snapshot}' not found.")
            cur.execute(
                "SELECT file_path, is_binary, content_text, content_base64 FROM project_files WHERE snapshot_id = %s",
                (row["id"],),
            )
            files = cur.fetchall()
            count = 0
            for f in files:
                target = os.path.abspath(os.path.join(out_abs, f["file_path"]))
                if not target.startswith(out_abs + os.sep):
                    continue
                os.makedirs(os.path.dirname(target), exist_ok=True)
                data = (
                    base64.b64decode(f["content_base64"])
                    if f["is_binary"]
                    else (f["content_text"] or "").encode("utf-8")
                )
                with open(target, "wb") as handle:
                    handle.write(data)
                count += 1
            return count
    finally:
        conn.close()


def list_snapshots() -> list[dict]:
    conn = psycopg2.connect(get_dsn())
    try:
        ensure_schema(conn)
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                "SELECT id, snapshot_code, label, total_files, total_bytes, created_at FROM project_snapshots ORDER BY id DESC LIMIT 20"
            )
            return [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Sync project files and SQLite DB to PostgreSQL via psycopg2")
    sub = parser.add_subparsers(dest="cmd", required=True)

    b = sub.add_parser("backup", help="Backup current project folder & SQLite DB to PostgreSQL")
    b.add_argument("--root", default=".")
    b.add_argument("--label", default="Bot + Project Full Backup")
    b.add_argument("--db", default="sub_admin_permissions.db")

    r = sub.add_parser("restore", help="Restore a saved snapshot from PostgreSQL")
    r.add_argument("--snapshot", default="latest")
    r.add_argument("--out", default="./restored_project")

    sub.add_parser("list", help="List saved snapshots")

    args = parser.parse_args()
    if args.cmd == "backup":
        res = backup_to_postgres(args.root, args.label, args.db)
        print(f"Saved snapshot {res['snapshot_code']}: {res['total_files']} files ({res['total_bytes']} bytes)")
    elif args.cmd == "restore":
        restored = restore_from_postgres(args.snapshot, args.out)
        print(f"Restored {restored} files into {args.out}")
    elif args.cmd == "list":
        for s in list_snapshots():
            print(f"{s['snapshot_code']} | {s['total_files']} files | {s['total_bytes']} bytes | {s['created_at']}")
`;
}

export function buildIntegratedBotFiles(rootDir: string): {
  botIntegratedPy: string;
  premiumSystemPy: string;
  pgVaultSyncPy: string;
  requirementsTxt: string;
} {
  const botSrcPath = path.join(rootDir, 'public', 'assets', 'aistudio', 'ntets_e2e52934.py');
  const premSrcPath = path.join(rootDir, 'public', 'assets', 'aistudio', 'bb_6e31c9ee.py');

  let botCode = fs.existsSync(botSrcPath) ? fs.readFileSync(botSrcPath, 'utf-8') : '';
  const premCode = fs.existsSync(premSrcPath) ? fs.readFileSync(premSrcPath, 'utf-8') : '';

  const pgVaultSyncPy = buildPgVaultSyncPy();
  const requirementsTxt = `pyTelegramBotAPI>=4.16.0\nselenium>=4.18.0\nrequests>=2.31.0\npsycopg2-binary>=2.9.9\n`;

  if (!botCode) {
    return {
      botIntegratedPy: '# Source bot file not found',
      premiumSystemPy: premCode,
      pgVaultSyncPy,
      requirementsTxt,
    };
  }

  // Normalize CRLF -> LF
  botCode = botCode.replace(/\r\n/g, '\n');

  // 1. Remove hardcoded fallback bot token for safe environment-based deployment
  botCode = botCode.replace(
    /BOT_TOKEN = os\.environ\.get\("TELEGRAM_BOT_TOKEN",\s*"[^"]*"\)\.strip\(\)/,
    'BOT_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()',
  );

  // 2. Import PremiumManager
  botCode = botCode.replace(
    'from selenium.webdriver.support import expected_conditions as EC',
    'from selenium.webdriver.support import expected_conditions as EC\nfrom premium_system import PremiumManager',
  );

  // 3. Keep DB initialization clean here; PremiumManager is instantiated after helper functions (load_member_details, admin_keyboard, etc.) are defined.

  // 4. Update get_user_keyboard to add My Membership + strict Owner-only Premium Management
  botCode = botCode.replace(
    `def get_user_keyboard(user_id=None):
    markup = get_main_keyboard(user_id)
    if user_id is not None and is_admin(user_id):
        markup.add(types.KeyboardButton("👑 Admin Control"))
    if user_id is not None and is_primary_admin(user_id):
        markup.add(types.KeyboardButton("🛡️ Owner Control"))
    return markup`,
    `def get_user_keyboard(user_id=None):
    markup = get_main_keyboard(user_id)
    if user_id is not None:
        markup.add(types.KeyboardButton(premium_manager._p_tr(user_id, "member_menu_btn")))
    if user_id is not None and is_admin(user_id):
        markup.add(types.KeyboardButton("👑 Admin Control"))
    if user_id is not None and is_primary_admin(user_id):
        markup.add(types.KeyboardButton("🛡️ Owner Control"))
    if user_id is not None and premium_manager.is_bot_owner(user_id):
        markup.add(types.KeyboardButton("👑 Premium Management"))
    return markup`,
  );

  // 5. Hook verified OTP billing + referral event inside run_noon_automation
  botCode = botCode.replace(
    `                        with open(SUCCESS_REPORT_FILE, "a", encoding="utf-8") as report:
                            report.write(f"{datetime.now().isoformat(timespec='seconds')}|{chat_id}\\n")`,
    `                        if premium_manager.get_setting("billing_point", "on_otp_verified") == "on_otp_verified":
                            premium_manager.consume_quota_atomic(
                                chat_id,
                                operation_type="otp_verified",
                                units=1,
                                meta={"country": country_code},
                            )
                        premium_manager.record_qualifying_referral_event(chat_id)
                        with open(SUCCESS_REPORT_FILE, "a", encoding="utf-8") as report:
                            report.write(f"{datetime.now().isoformat(timespec='seconds')}|{chat_id}\\n")`,
  );

  // 6. Hook /start referral deep-link
  botCode = botCode.replace(
    `    track_member(message.from_user)`,
    `    track_member(message.from_user)
    start_parts = (message.text or "").split(maxsplit=1)
    if len(start_parts) == 2 and start_parts[1].strip().upper().startswith("REF"):
        premium_manager.register_referral_link(user_id, start_parts[1].strip())`,
  );

  // 7. Hook pre-flight quota check & on_phone_submit billing in process_phone_and_run
  botCode = botCode.replace(
    `    proc_msg = bot.send_message(`,
    `    billing_point = premium_manager.get_setting("billing_point", "on_otp_verified")
    if billing_point == "on_phone_submit":
        allowed, denial_msg = premium_manager.consume_quota_atomic(
            user_id, operation_type="otp_phone_submit", units=1, meta={"country": country_code}
        )
        if not allowed:
            bot.send_message(message.chat.id, denial_msg, reply_markup=premium_manager.user_membership_keyboard())
            return
    else:
        eff_limit, plan_name, sub_status = premium_manager.get_effective_daily_limit(user_id)
        used_today = premium_manager.get_used_today(user_id)
        if not premium_manager.is_bot_owner(user_id) and (eff_limit <= 0 or used_today >= eff_limit):
            if eff_limit <= 0:
                denial_msg = premium_manager._p_tr(user_id, "no_active_sub", status=sub_status)
            else:
                denial_msg = premium_manager._p_tr(
                    user_id,
                    "quota_exceeded",
                    plan_name=plan_name,
                    daily_limit=eff_limit,
                    used_today=used_today,
                    remaining=max(0, eff_limit - used_today),
                )
            bot.send_message(message.chat.id, denial_msg, reply_markup=premium_manager.user_membership_keyboard())
            return

    proc_msg = bot.send_message(`,
  );

  // 8. Instantiate PremiumManager (after all helpers like load_member_details & admin_keyboard are defined) and register handlers BEFORE the catch-all callback handler
  botCode = botCode.replace(
    '# ইনলাইন বাটন হ্যান্ডলার\n@bot.callback_query_handler(func=lambda call: True)',
    `def _open_support_from_premium(cid, uid):
    support_username = get_app_setting("support_username", "").strip()
    if not support_username:
        bot.send_message(cid, tr(uid, "support_not_set"), reply_markup=get_user_keyboard(uid))
        return
    mk = types.InlineKeyboardMarkup(row_width=1)
    mk.add(types.InlineKeyboardButton(f"💬 @{support_username}", url=f"https://t.me/{support_username}"))
    bot.send_message(cid, tr(uid, "support_msg"), reply_markup=mk)


premium_manager = PremiumManager(
    bot=bot,
    db_path=PERMISSIONS_DB,
    owner_ids=ADMIN_IDS,
    lang_getter=get_user_language,
    member_details_loader=lambda: load_member_details(),
    members_loader=lambda: load_ids(MEMBERS_FILE),
    main_admin_panel_opener=lambda cid, uid: bot.send_message(cid, "🎛️ Admin Control Panel", reply_markup=admin_keyboard(uid)),
    support_panel_opener=_open_support_from_premium,
)

# প্রিমিয়াম সাবস্ক্রিপশন ও মেম্বারশিপ হ্যান্ডলার (অবশ্যই catch-all হ্যান্ডলারের আগে)
premium_manager.register_handlers()

# ইনলাইন বাটন হ্যান্ডলার
@bot.callback_query_handler(func=lambda call: True)`,
  );

  botCode = botCode.replace(
    'bot.infinity_polling()',
    'premium_manager.start_expiry_notifier(interval_seconds=300)\nbot.infinity_polling()',
  );

  return {
    botIntegratedPy: botCode,
    premiumSystemPy: premCode,
    pgVaultSyncPy,
    requirementsTxt,
  };
}
