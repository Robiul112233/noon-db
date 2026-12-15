import os
import getpass
import csv
import io
import logging
import sqlite3
import time
import threading
import queue
import re
import random
import concurrent.futures
import requests
from concurrent.futures import ThreadPoolExecutor, as_completed
from collections import Counter
from datetime import datetime
import telebot
from telebot import types
from telebot.apihelper import ApiTelegramException

from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC


# ------------------ ১. টেলিগ্রাম বট কনফিগারেশন ------------------
BOT_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "9090979194:AAFxmSniiWq6egy9Ivwc-4BQv-sUt29RCFE").strip()
if not BOT_TOKEN:
    BOT_TOKEN = getpass.getpass("Telegram bot token (input hidden): ").strip()
if not BOT_TOKEN:
    raise RuntimeError("A Telegram bot token is required.")
token_id, separator, token_secret = BOT_TOKEN.partition(":")
if not separator or not token_id.isdigit() or not token_secret:
    raise ValueError(
        "Invalid Telegram bot token. Paste the complete token from BotFather; "
        "it should contain a numeric bot ID, a colon, and a secret."
    )
ADMIN_IDS = {6864515052}  # Primary Admin Telegram user ID
SUB_OWNERS_FILE = "sub_owners.txt"
PROXIES_FILE = "proxies.txt"
SUB_ADMINS_FILE = "sub_admins.txt"
BANNED_USERS_FILE = "banned_users.txt"
BOT_STATUS_FILE = "bot_status.txt"
SUCCESS_REPORT_FILE = "success_report.log"
SERVER_LOG_FILE = "error.log"
UNVERIFIED_ACCOUNT_FILE = "accounts.txt"
MEMBERS_FILE = "members.txt"
PENDING_REQUESTS_FILE = "pending_requests.txt"
APPROVED_USERS_FILE = "approved_users.txt"
MEMBER_DETAILS_FILE = "member_details.txt"
ACCOUNT_EXPORT_FILE = "verified_accounts.csv"
COUNTRY_ACCOUNT_EXPORT_FILES = {
    "+966": "verified_accounts_966.csv",
    "+971": "verified_accounts_971.csv",
}
PERMISSIONS_DB = "sub_admin_permissions.db"
LEADERBOARD_RESET_CALLBACK = "admin_reset_leaderboard"
DEFAULT_SIGNUP_PASSWORD = "Mandi44#"
pending_admin_inputs = {}
user_states = {}
active_sessions = {}
active_session_cancel_events = {}
bot = telebot.TeleBot(BOT_TOKEN)
EMAIL_ADDRESS_PATTERN = re.compile(
    r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9]"
    r"(?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$"
)
TELEGRAM_USERNAME_PATTERN = re.compile(r"^[A-Za-z][A-Za-z0-9_]{3,31}$")

logging.basicConfig(filename=SERVER_LOG_FILE, level=logging.INFO, format="%(asctime)s %(message)s")

# ------------------ ১.১ মাল্টি-ল্যাঙ্গুয়েজ সাপোর্ট (Bangla, Arabic, English, Urdu) ------------------
SUPPORTED_LANGUAGES = {
    "bn": "বাংলা",
    "ar": "العربية",
    "en": "English",
    "ur": "اردو",
}

TRANSLATIONS = {
    "bn": {
        "choose_lang": "🌐 অনুগ্রহ করে আপনার পছন্দের ভাষা নির্বাচন করুন:",
        "lang_selected": "✅ ভাষা **বাংলা** নির্ধারণ করা হয়েছে।",
        "banned": "⛔ আপনাকে ব্যান করা হয়েছে।",
        "pending_approval": "🔒 আপনার access request pending আছে। Admin অনুমোদন করলে আপনি OTP ব্যবহার করতে পারবেন।",
        "bot_offline": "⚠️ Bot is temporarily offline.",
        "bot_unavailable": "⚠️ এই বটটি বর্তমানে unavailable.",
        "need_approval": "🔒 আগে Admin approval প্রয়োজন। /start চাপুন।",
        "welcome": "স্বাগতম! ওটিপি পাঠাতে নিচে **Send Otp** বাটনে ক্লিক করুন।",
        "send_otp_btn": "Send Otp",
        "support_btn": "Support",
        "cancel_btn": "❌ Cancel",
        "already_running": "⚠️ আপনার একটি অটোমেশন প্রসেস ইতিমধ্যেই চালু আছে।",
        "join_channel_msg": (
            "📢 বটটি ব্যবহার করতে হলে আগে আমাদের চ্যানেলে জয়েন করুন।\n\n"
            "চ্যানেলে জয়েন করার পর নিচের **✅ Joined / Verify** বাটনে ক্লিক করুন:"
        ),
        "join_channel_btn": "📢 Join Channel",
        "verify_join_btn": "✅ Joined / Verify",
        "not_joined_alert": "❌ আপনি এখনো চ্যানেলে জয়েন করেননি! আগে চ্যানেলে জয়েন করে আবার চেষ্টা করুন।",
        "joined_success": "✅ চ্যানেল ভেরিফিকেশন সফল হয়েছে!",
        "support_msg": "🛠️ যেকোনো সাহায্য বা সমস্যার জন্য নিচের বাটনে ক্লিক করে Support Admin-এর সাথে যোগাযোগ করুন:",
        "support_not_set": "⚠️ Support Admin এখনো সেট করা হয়নি।",
        "ask_phone": (
            "📱 **অনুগ্রহ করে Country Code (+971 বা +966) সহ full number-টি লিখুন:**\n\n"
            "💡 **Standard Format Examples:**\n"
            "🇦🇪 UAE: `+971564312877`\n"
            "🇸🇦 Saudi: `+966540470105`\n\n"
            "⚠️ **Note:** Number-এর শুরুতে অবশ্যই **+971** বা **+966** থাকতে হবে।"
        ),
        "cancelled": "🚫 প্রসেস বাতিল করা হয়েছে।",
        "invalid_phone": (
            "❌ **Number format সঠিক নয়!**\n\n"
            "অনুগ্রহ করে Country Code (**+971** বা **+966**) সহ number পাঠান।\n\n"
            "👉 **সঠিক Example:**\n"
            "• `+971564312877` (UAE)\n"
            "• `+966540470105` (Saudi Arabia)"
        ),
        "processing": "⏳ **আপনার নম্বরে কাজ চলছে...**",
        "otp_err_header": "❌ **ভুল ওটিপি ({err})!**",
        "otp_wa_header": "💬 **WhatsApp-এ ওটিপি (OTP) পাঠানো হয়েছে!**",
        "otp_sms_header": "📱 **SMS-এ ওটিপি (OTP) পাঠানো হয়েছে!**",
        "otp_default_header": "✅ **ওটিপি (OTP) পাঠানো হয়েছে!**",
        "otp_ready": "✅ Resend Available",
        "otp_body": (
            "{header}\n\n"
            "🔢 **Attempts Left:** `{attempts}`\n"
            "⏳ **Resend Countdown:** {timer}\n\n"
            "🔑 অনুগ্রহ করে **৬ ডিজিটের OTP** লিখে পাঠান:"
        ),
        "otp_verified": "🎉 **ওটিপি সফলভাবে ভেরিফাই হয়েছে!**",
        "otp_submit_err": "❌ ওটিপি সাবমিটে সমস্যা: {err}",
        "general_err": "❌ সমস্যা হয়েছে: {err}",
        "prompt_6digit": "⚠️ অনুগ্রহ করে **৬ ডিজিটের ওটিপি** দিন অথবা প্রসেস বাতিল করতে **❌ Cancel** বাটনে চাপুন।",
    },
    "ar": {
        "choose_lang": "🌐 يرجى اختيار لغتك المفضلة:",
        "lang_selected": "✅ تم تعيين اللغة إلى **العربية**.",
        "banned": "⛔ لقد تم حظرك من استخدام البوت.",
        "pending_approval": "🔒 طلب الانضمام الخاص بك قيد الانتظار. يمكنك استخدام OTP بعد موافقة المشرف.",
        "bot_offline": "⚠️ البوت متوقف مؤقتاً.",
        "bot_unavailable": "⚠️ هذا البوت غير متاح حالياً.",
        "need_approval": "🔒 يتطلب موافقة المشرف أولاً. اضغط على /start.",
        "welcome": "أهلاً بك! اضغط على زر **Send Otp** بالأسفل لإرسال رمز التحقق.",
        "send_otp_btn": "Send Otp",
        "support_btn": "Support",
        "cancel_btn": "❌ Cancel",
        "already_running": "⚠️ لديك عملية أتمتة قيد التشغيل بالفعل.",
        "join_channel_msg": (
            "📢 لاستخدام البوت، يرجى الانضمام إلى قناتنا أولاً.\n\n"
            "بعد الانضمام اضغط على زر **✅ تم الانضمام / تحقق** بالأسفل:"
        ),
        "join_channel_btn": "📢 انضم إلى القناة",
        "verify_join_btn": "✅ تم الانضمام / تحقق",
        "not_joined_alert": "❌ لم تنضم إلى القناة بعد! يرجى الانضمام ثم المحاولة مرة أخرى.",
        "joined_success": "✅ تم التحقق من الانضمام بنجاح!",
        "support_msg": "🛠️ للمساعدة أو الدعم الفني، اضغط على الزر بالأسفل للتواصل مع مشرف الدعم:",
        "support_not_set": "⚠️ لم يتم تعيين مشرف الدعم بعد.",
        "ask_phone": (
            "📱 **يرجى كتابة الرقم الكامل مع رمز الدولة (+971 أو +966):**\n\n"
            "💡 **أمثلة صحيحة:**\n"
            "🇦🇪 الإمارات: `+971564312877`\n"
            "🇸🇦 السعودية: `+966540470105`\n\n"
            "⚠️ **ملاحظة:** يجب أن يبدأ الرقم بـ **+971** أو **+966**."
        ),
        "cancelled": "🚫 تم إلغاء العملية.",
        "invalid_phone": (
            "❌ **صيغة الرقم غير صحيحة!**\n\n"
            "يرجى إرسال الرقم مع رمز الدولة (**+971** أو **+966**).\n\n"
            "👉 **مثال صحيح:**\n"
            "• `+971564312877` (الإمارات)\n"
            "• `+966540470105` (السعودية)"
        ),
        "processing": "⏳ **جاري العمل على رقمك...**",
        "otp_err_header": "❌ **رمز OTP غير صحيح ({err})!**",
        "otp_wa_header": "💬 **تم إرسال رمز OTP عبر WhatsApp!**",
        "otp_sms_header": "📱 **تم إرسال رمز OTP عبر SMS!**",
        "otp_default_header": "✅ **تم إرسال رمز OTP!**",
        "otp_ready": "✅ متاح لإعادة الإرسال",
        "otp_body": (
            "{header}\n\n"
            "🔢 **المحاولات المتبقية:** `{attempts}`\n"
            "⏳ **إعادة الإرسال خلال:** {timer}\n\n"
            "🔑 يرجى كتابة **رمز OTP المكون من 6 أرقام**:"
        ),
        "otp_verified": "🎉 **تم التحقق من رمز OTP بنجاح!**",
        "otp_submit_err": "❌ خطأ أثناء إرسال OTP: {err}",
        "general_err": "❌ حدث خطأ: {err}",
        "prompt_6digit": "⚠️ يرجى إدخال **رمز OTP مكون من 6 أرقام** أو الضغط على **❌ Cancel** للإلغاء.",
    },
    "en": {
        "choose_lang": "🌐 Please select your preferred language:",
        "lang_selected": "✅ Language set to **English**.",
        "banned": "⛔ You have been banned.",
        "pending_approval": "🔒 Your access request is pending. Once an admin approves, you can use OTP.",
        "bot_offline": "⚠️ Bot is temporarily offline.",
        "bot_unavailable": "⚠️ This bot is currently unavailable.",
        "need_approval": "🔒 Admin approval is required first. Press /start.",
        "welcome": "Welcome! Click **Send Otp** below to send an OTP.",
        "send_otp_btn": "Send Otp",
        "support_btn": "Support",
        "cancel_btn": "❌ Cancel",
        "already_running": "⚠️ You already have an active automation process.",
        "join_channel_msg": (
            "📢 To use this bot, please join our channel first.\n\n"
            "After joining, click **✅ Joined / Verify** below:"
        ),
        "join_channel_btn": "📢 Join Channel",
        "verify_join_btn": "✅ Joined / Verify",
        "not_joined_alert": "❌ You have not joined the channel yet! Please join first and try again.",
        "joined_success": "✅ Channel membership verified!",
        "support_msg": "🛠️ For any help or inquiries, click the button below to contact the Support Admin:",
        "support_not_set": "⚠️ Support Admin has not been configured yet.",
        "ask_phone": (
            "📱 **Please enter the full number with Country Code (+971 or +966):**\n\n"
            "💡 **Standard Format Examples:**\n"
            "🇦🇪 UAE: `+971564312877`\n"
            "🇸🇦 Saudi: `+966540470105`\n\n"
            "⚠️ **Note:** The number must start with **+971** or **+966**."
        ),
        "cancelled": "🚫 Process has been cancelled.",
        "invalid_phone": (
            "❌ **Invalid number format!**\n\n"
            "Please send the number with Country Code (**+971** or **+966**).\n\n"
            "👉 **Valid Examples:**\n"
            "• `+971564312877` (UAE)\n"
            "• `+966540470105` (Saudi Arabia)"
        ),
        "processing": "⏳ **Working on your number...**",
        "otp_err_header": "❌ **Invalid OTP ({err})!**",
        "otp_wa_header": "💬 **OTP sent via WhatsApp!**",
        "otp_sms_header": "📱 **OTP sent via SMS!**",
        "otp_default_header": "✅ **OTP has been sent!**",
        "otp_ready": "✅ Resend Available",
        "otp_body": (
            "{header}\n\n"
            "🔢 **Attempts Left:** `{attempts}`\n"
            "⏳ **Resend Countdown:** {timer}\n\n"
            "🔑 Please enter the **6-digit OTP**:"
        ),
        "otp_verified": "🎉 **OTP verified successfully!**",
        "otp_submit_err": "❌ Error submitting OTP: {err}",
        "general_err": "❌ An error occurred: {err}",
        "prompt_6digit": "⚠️ Please enter the **6-digit OTP** or press **❌ Cancel** to stop.",
    },
    "ur": {
        "choose_lang": "🌐 براہ کرم اپنی پسندیدہ زبان منتخب کریں:",
        "lang_selected": "✅ زبان **اردو** منتخب کر لی گئی ہے۔",
        "banned": "⛔ آپ پر پابندی لگا دی گئی ہے۔",
        "pending_approval": "🔒 آپ کی رسائی کی درخواست زیر التواء ہے۔ ایڈمن کی منظوری کے بعد آپ OTP استعمال کر سکیں گے۔",
        "bot_offline": "⚠️ بوٹ عارضی طور پر آف لائن ہے۔",
        "bot_unavailable": "⚠️ یہ بوٹ فی الحال دستیاب نہیں ہے۔",
        "need_approval": "🔒 پہلے ایڈمن کی منظوری ضروری ہے۔ /start دبائیں۔",
        "welcome": "خوش آمدید! OTP بھیجنے کے لیے نیچے **Send Otp** بٹن پر کلک کریں۔",
        "send_otp_btn": "Send Otp",
        "support_btn": "Support",
        "cancel_btn": "❌ Cancel",
        "already_running": "⚠️ آپ کا ایک آٹومیشن عمل پہلے سے جاری ہے۔",
        "join_channel_msg": (
            "📢 اس بوٹ کو استعمال کرنے کے لیے پہلے ہمارے چینل میں شامل ہوں۔\n\n"
            "شامل ہونے کے بعد نیچے **✅ شامل ہو گیا / تصدیق کریں** بٹن پر کلک کریں:"
        ),
        "join_channel_btn": "📢 چینل جوائن کریں",
        "verify_join_btn": "✅ شامل ہو گیا / تصدیق کریں",
        "not_joined_alert": "❌ آپ ابھی تک چینل میں شامل نہیں ہوئے! پہلے چینل جوائن کریں اور دوبارہ کوشش کریں۔",
        "joined_success": "✅ چینل کی تصدیق کامیاب ہو گئی!",
        "support_msg": "🛠️ کسی بھی مدد یا مسئلے کے لیے نیچے بٹن پر کلک کر کے سپورٹ ایڈمن سے رابطہ کریں:",
        "support_not_set": "⚠️ سپورٹ ایڈمن ابھی تک سیٹ نہیں کیا گیا۔",
        "ask_phone": (
            "📱 **براہ کرم کنٹری کوڈ (+971 یا +966) کے ساتھ مکمل نمبر لکھیں:**\n\n"
            "💡 **درست مثالیں:**\n"
            "🇦🇪 یو اے ای: `+971564312877`\n"
            "🇸🇦 سعودی عرب: `+966540470105`\n\n"
            "⚠️ **نوٹ:** نمبر کے شروع میں **+971** یا **+966** ہونا ضروری ہے۔"
        ),
        "cancelled": "🚫 عمل منسوخ کر دیا گیا ہے۔",
        "invalid_phone": (
            "❌ **نمبر کا فارمیٹ درست نہیں ہے!**\n\n"
            "براہ کرم کنٹری کوڈ (**+971** یا **+966**) کے ساتھ نمبر بھیجیں۔\n\n"
            "👉 **درست مثالیں:**\n"
            "• `+971564312877` (یو اے ای)\n"
            "• `+966540470105` (سعودی عرب)"
        ),
        "processing": "⏳ **آپ کے نمبر پر کام جاری ہے...**",
        "otp_err_header": "❌ **غلط OTP ({err})!**",
        "otp_wa_header": "💬 **WhatsApp پر OTP بھیج دیا گیا ہے!**",
        "otp_sms_header": "📱 **SMS پر OTP بھیج دیا گیا ہے!**",
        "otp_default_header": "✅ **OTP بھیج دیا گیا ہے!**",
        "otp_ready": "✅ دوبارہ بھیجنے کے لیے تیار",
        "otp_body": (
            "{header}\n\n"
            "🔢 **باقی کوششیں:** `{attempts}`\n"
            "⏳ **دوبارہ بھیجنے کا وقت:** {timer}\n\n"
            "🔑 براہ کرم **6 ہندسوں کا OTP** لکھ کر بھیجیں:"
        ),
        "otp_verified": "🎉 **OTP کامیابی سے تصدیق ہو گیا!**",
        "otp_submit_err": "❌ OTP جمع کرانے میں مسئلہ: {err}",
        "general_err": "❌ ایک مسئلہ پیش آیا: {err}",
        "prompt_6digit": "⚠️ براہ کرم **6 ہندسوں کا OTP** درج کریں یا منسوخ کرنے کے لیے **❌ Cancel** دبائیں۔",
    },
}


def init_language_db():
    with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS user_languages (
                user_id INTEGER PRIMARY KEY,
                lang TEXT NOT NULL DEFAULT 'bn'
            )
            """
        )
        connection.commit()


def set_user_language(user_id, lang_code):
    if lang_code not in SUPPORTED_LANGUAGES:
        lang_code = "bn"
    init_language_db()
    with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
        connection.execute(
            "INSERT OR REPLACE INTO user_languages (user_id, lang) VALUES (?, ?)",
            (user_id, lang_code),
        )
        connection.commit()


def get_user_language(user_id):
    init_language_db()
    with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
        row = connection.execute(
            "SELECT lang FROM user_languages WHERE user_id = ?",
            (user_id,),
        ).fetchone()
    if row and row[0] in SUPPORTED_LANGUAGES:
        return row[0]
    return "bn"


def tr(user_id, key, **kwargs):
    lang = get_user_language(user_id)
    template = TRANSLATIONS.get(lang, TRANSLATIONS["bn"]).get(key, TRANSLATIONS["bn"].get(key, key))
    return template.format(**kwargs) if kwargs else template


def get_language_keyboard():
    markup = types.InlineKeyboardMarkup(row_width=2)
    markup.add(
        types.InlineKeyboardButton("🇧🇩 বাংলা (Bangla)", callback_data="lang_bn"),
        types.InlineKeyboardButton("🇸🇦 العربية (Arabic)", callback_data="lang_ar"),
        types.InlineKeyboardButton("🇬🇧 English", callback_data="lang_en"),
        types.InlineKeyboardButton("🇵🇰 اردو (Urdu)", callback_data="lang_ur"),
    )
    return markup


proxy_index = 0
proxy_lock = threading.Lock()


def get_next_proxy():
    global proxy_index
    try:
        with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
            cursor = connection.cursor()
            cursor.execute("SELECT proxy_str FROM proxies WHERE status = 'ACTIVE' ORDER BY id ASC")
            proxies = [row[0] for row in cursor.fetchall()]

        if not proxies:
            logging.warning("No active proxies found in database!")
            return None

        with proxy_lock:
            total_proxies = len(proxies)
            selected_proxy = proxies[proxy_index % total_proxies]
            proxy_index = (proxy_index + 1) % total_proxies

        return selected_proxy
    except Exception as e:
        logging.error(f"Error fetching next proxy: {e}")
        return None


def init_email_db():
    with sqlite3.connect(PERMISSIONS_DB) as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS emails (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT UNIQUE,
                status TEXT NOT NULL DEFAULT 'UNUSED'
                    CHECK (status IN ('UNUSED', 'USED'))
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        connection.commit()


def init_proxy_db():
    with sqlite3.connect(PERMISSIONS_DB) as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS proxies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                proxy_str TEXT UNIQUE,
                status TEXT NOT NULL DEFAULT 'ACTIVE'
            )
            """
        )
        connection.commit()


init_email_db()
init_proxy_db()
init_language_db()


# ------------------ ১.২ অ্যাপ সেটিংস (Channel, Support, Welcome Text) ------------------
def get_app_setting(key, default=""):
    with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
        row = connection.execute(
            "SELECT value FROM app_settings WHERE key = ?",
            (key,),
        ).fetchone()
    return row[0] if row else default


def set_app_setting(key, value):
    with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
        connection.execute(
            "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
            (key, value),
        )
        connection.commit()


def delete_app_setting(key):
    with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
        connection.execute("DELETE FROM app_settings WHERE key = ?", (key,))
        connection.commit()


def parse_channel_input(raw_text):
    """
    Returns (chat_id_str, join_link, error_msg).
    Supported formats:
      - @channelusername
      - https://t.me/channelusername
      - -1001234567890 | https://t.me/+inviteLink
    """
    text = (raw_text or "").strip()
    if not text:
        return None, None, "⚠️ চ্যানেল লিংক ফাঁকা রাখা যাবে না।"

    if "|" in text:
        chat_part, link_part = [part.strip() for part in text.split("|", 1)]
        if not chat_part or not link_part:
            return None, None, "⚠️ সঠিক ফরম্যাট দিন: `-1001234567890 | https://t.me/+xxxx`"
        if not (chat_part.startswith("@") or chat_part.lstrip("-").isdigit()):
            return None, None, "⚠️ Channel ID অবশ্যই `-100...` অথবা `@username` হতে হবে।"
        if link_part.startswith("t.me/"):
            link_part = "https://" + link_part
        if not (link_part.startswith("https://t.me/") or link_part.startswith("http://t.me/")):
            return None, None, "⚠️ সঠিক Telegram চ্যানেল লিংক (`https://t.me/...`) দিন।"
        return chat_part, link_part, None

    if text.startswith("@"):
        username = text[1:].strip()
        if not TELEGRAM_USERNAME_PATTERN.fullmatch(username):
            return None, None, "⚠️ সঠিক চ্যানেল ইউজারনেম (`@channelname`) দিন।"
        return f"@{username}", f"https://t.me/{username}", None

    cleaned_url = text
    if cleaned_url.startswith("t.me/"):
        cleaned_url = "https://" + cleaned_url

    if cleaned_url.startswith("https://t.me/") or cleaned_url.startswith("http://t.me/"):
        path = cleaned_url.split("t.me/", 1)[1].split("?", 1)[0].strip("/")
        if not path:
            return None, None, "⚠️ সঠিক চ্যানেল লিংক দিন।"
        if path.startswith("+") or path.startswith("joinchat/"):
            return (
                None,
                None,
                "⚠️ Private channel-এর জন্য Channel ID এবং Invite Link একসাথে দিন।\n"
                "উদাহরণ: `-1001234567890 | https://t.me/+AbCdEfGh`",
            )
        username = path.split("/", 1)[0]
        if not TELEGRAM_USERNAME_PATTERN.fullmatch(username):
            return None, None, "⚠️ সঠিক পাবলিক চ্যানেল লিংক (`https://t.me/channelname`) দিন।"
        return f"@{username}", f"https://t.me/{username}", None

    return (
        None,
        None,
        "⚠️ সঠিক ফরম্যাটে চ্যানেল লিংক দিন:\n"
        "• পাবলিক চ্যানেল: `@mychannel` বা `https://t.me/mychannel`\n"
        "• প্রাইভেট চ্যানেল: `-1001234567890 | https://t.me/+invite`",
    )


def parse_support_username(raw_text):
    text = (raw_text or "").strip()
    if text.startswith("https://t.me/"):
        text = text[len("https://t.me/"):]
    elif text.startswith("http://t.me/"):
        text = text[len("http://t.me/"):]
    elif text.startswith("t.me/"):
        text = text[len("t.me/"):]
    text = text.split("?", 1)[0].strip("/").lstrip("@").strip()
    if not TELEGRAM_USERNAME_PATTERN.fullmatch(text):
        return None
    return text


def is_user_in_required_channel(user_id):
    if is_admin(user_id):
        return True
    channel_chat_id = get_app_setting("required_channel_chat_id", "").strip()
    if not channel_chat_id:
        return True
    try:
        chat_target = int(channel_chat_id) if channel_chat_id.lstrip("-").isdigit() else channel_chat_id
        member = bot.get_chat_member(chat_target, user_id)
        if member.status in {"creator", "administrator", "member"}:
            return True
        if member.status == "restricted":
            return bool(getattr(member, "is_member", True))
        return False
    except ApiTelegramException as exc:
        logging.warning("Channel check failed user=%s channel=%s: %s", user_id, channel_chat_id, exc)
        return False
    except Exception as exc:
        logging.warning("Unexpected channel check error user=%s: %s", user_id, exc)
        return False


def send_force_join_prompt(chat_id, user_id):
    channel_link = get_app_setting("required_channel_link", "").strip()
    markup = types.InlineKeyboardMarkup(row_width=1)
    if channel_link:
        markup.add(types.InlineKeyboardButton(tr(user_id, "join_channel_btn"), url=channel_link))
    markup.add(types.InlineKeyboardButton(tr(user_id, "verify_join_btn"), callback_data="check_channel_join"))
    bot.send_message(
        chat_id,
        tr(user_id, "join_channel_msg"),
        parse_mode="Markdown",
        reply_markup=markup,
    )


def check_single_proxy(proxy_id, proxy_str, timeout=7):
    clean_proxy = proxy_str.replace("http://", "").replace("https://", "").replace("socks5://", "").strip()
    proxies_dict = {
        "http": f"socks5://{clean_proxy}",
        "https": f"socks5://{clean_proxy}"
    }

    is_alive = False
    try:
        res = requests.get("https://httpbin.org/ip", proxies=proxies_dict, timeout=timeout)
        if res.status_code == 200:
            is_alive = True
    except Exception:
        try:
            http_dict = {
                "http": f"http://{clean_proxy}",
                "https": f"http://{clean_proxy}"
            }
            res = requests.get("https://httpbin.org/ip", proxies=http_dict, timeout=timeout)
            if res.status_code == 200:
                is_alive = True
        except Exception:
            is_alive = False

    new_status = 'ACTIVE' if is_alive else 'DEAD'

    try:
        with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
            connection.execute(
                "UPDATE proxies SET status = ? WHERE id = ?",
                (new_status, proxy_id)
            )
            connection.commit()
    except Exception as e:
        logging.error(f"Failed to update proxy status for ID {proxy_id}: {e}")

    return is_alive


def run_proxy_health_check(max_workers=10):
    with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
        cursor = connection.cursor()
        cursor.execute("SELECT id, proxy_str FROM proxies")
        all_proxies = cursor.fetchall()

    if not all_proxies:
        return 0, 0, 0

    total = len(all_proxies)
    live_count = 0
    dead_count = 0

    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        futures = {
            executor.submit(check_single_proxy, pid, pstr): pid
            for pid, pstr in all_proxies
        }
        for future in as_completed(futures):
            alive = future.result()
            if alive:
                live_count += 1
            else:
                dead_count += 1

    return total, live_count, dead_count


def get_signup_password(country_code):
    if country_code not in COUNTRY_ACCOUNT_EXPORT_FILES:
        raise ValueError(f"Unsupported signup password country code: {country_code}")

    with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
        row = connection.execute(
            "SELECT value FROM app_settings WHERE key = ?",
            (f"signup_password_{country_code[1:]}",),
        ).fetchone()
        if row is None:
            row = connection.execute(
                "SELECT value FROM app_settings WHERE key = 'signup_password'"
            ).fetchone()
    return row[0] if row else DEFAULT_SIGNUP_PASSWORD


def set_signup_password(country_code, password):
    if country_code not in COUNTRY_ACCOUNT_EXPORT_FILES:
        raise ValueError(f"Unsupported signup password country code: {country_code}")

    with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
        connection.execute(
            "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
            (f"signup_password_{country_code[1:]}", password),
        )
        connection.commit()


def fetch_and_use_email():
    with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = connection.execute(
            "SELECT id, email FROM emails WHERE status = 'UNUSED' ORDER BY id LIMIT 1"
        ).fetchone()
        if row is None:
            return None

        email_id, email = row
        cursor = connection.execute(
            "UPDATE emails SET status = 'USED' WHERE id = ? AND status = 'UNUSED'",
            (email_id,),
        )
        if cursor.rowcount != 1:
            return None
        connection.commit()
        return email


class AutomationCancelled(Exception):
    pass


class NoUnusedEmailError(Exception):
    pass


def delete_server_log():
    log_path = os.path.abspath(SERVER_LOG_FILE)
    root_logger = logging.getLogger()
    closed_handlers = []

    for handler in list(root_logger.handlers):
        if isinstance(handler, logging.FileHandler):
            handler_path = os.path.abspath(getattr(handler, "baseFilename", ""))
            if handler_path == log_path:
                handler.flush()
                handler.close()
                root_logger.removeHandler(handler)
                closed_handlers.append(handler)

    try:
        if os.path.isfile(SERVER_LOG_FILE):
            os.remove(SERVER_LOG_FILE)
    finally:
        if closed_handlers:
            new_handler = logging.FileHandler(SERVER_LOG_FILE, encoding="utf-8")
            new_handler.setLevel(logging.INFO)
            new_handler.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
            root_logger.addHandler(new_handler)


# ------------------ ২. সাহায্যকারী ফাংশনসমূহ ------------------
def parse_phone(raw_phone):
    if not raw_phone:
        return None, None, None

    cleaned = ''.join(filter(str.isdigit, str(raw_phone)))
    country_code = None

    if cleaned.startswith("00971"):
        country_code = "+971"
        cleaned = cleaned[5:]
    elif cleaned.startswith("971"):
        country_code = "+971"
        cleaned = cleaned[3:]
    elif cleaned.startswith("00966"):
        country_code = "+966"
        cleaned = cleaned[5:]
    elif cleaned.startswith("966"):
        country_code = "+966"
        cleaned = cleaned[3:]

    while cleaned.startswith("0"):
        cleaned = cleaned[1:]

    if not country_code and len(cleaned) == 9:
        if cleaned[:2] in ["51", "53", "57", "59"]:
            country_code = "+966"
        else:
            country_code = "+971"

    if country_code and len(cleaned) == 9:
        area_code = cleaned[:2]
        phone_number = cleaned[2:]
        return country_code, area_code, phone_number

    return None, None, None


def get_main_keyboard(user_id=None):
    markup = types.ReplyKeyboardMarkup(row_width=2, resize_keyboard=True)
    otp_btn = tr(user_id, "send_otp_btn") if user_id is not None else "Send Otp"
    support_btn = tr(user_id, "support_btn") if user_id is not None else "Support"
    markup.add(
        types.KeyboardButton(otp_btn),
        types.KeyboardButton(support_btn),
    )
    return markup


def get_user_keyboard(user_id=None):
    markup = get_main_keyboard(user_id)
    if user_id is not None and is_admin(user_id):
        markup.add(types.KeyboardButton("👑 Admin Control"))
    if user_id is not None and is_primary_admin(user_id):
        markup.add(types.KeyboardButton("🛡️ Owner Control"))
    return markup


def get_cancel_keyboard(user_id=None):
    markup = types.ReplyKeyboardMarkup(row_width=1, resize_keyboard=True)
    btn_text = tr(user_id, "cancel_btn") if user_id is not None else "❌ Cancel"
    markup.add(types.KeyboardButton(btn_text))
    return markup


def build_otp_inline_keyboard(wa_enabled, sms_enabled):
    markup = types.InlineKeyboardMarkup(row_width=2)
    buttons = []

    if wa_enabled:
        buttons.append(types.InlineKeyboardButton("💬 WhatsApp OTP", callback_data="resend_wa"))
    if sms_enabled:
        buttons.append(types.InlineKeyboardButton("📲 SMS OTP", callback_data="resend_sms"))

    if buttons:
        markup.add(*buttons)

    markup.add(types.InlineKeyboardButton("❌ Cancel Process", callback_data="cancel_process"))
    return markup


# ------------------ ৩. ওয়েব পেজ স্টেট রিডার ------------------
def get_otp_page_state(driver):
    try:
        attempts = driver.find_element(By.XPATH, "//div[contains(@class, 'attemptsContainer')]//strong").text.strip()
    except Exception:
        attempts = "N/A"

    try:
        cd_elem = driver.find_element(By.XPATH, "//span[contains(@class, 'resendCountdown')]")
        countdown = cd_elem.text.strip()
    except Exception:
        countdown = "Ready"

    try:
        wa_btn = driver.find_element(By.XPATH, "//button[contains(@class, 'optionButton') and (contains(., 'WhatsApp') or contains(., 'whatsapp'))]")
        wa_enabled = (wa_btn.get_attribute("disabled") is None) and wa_btn.is_enabled()
    except Exception:
        wa_enabled = False

    try:
        sms_btn = driver.find_element(By.XPATH, "//button[contains(@class, 'optionButton') and (contains(., 'SMS') or contains(., 'sms'))]")
        sms_enabled = (sms_btn.get_attribute("disabled") is None) and sms_btn.is_enabled()
    except Exception:
        sms_enabled = False

    return attempts, countdown, wa_enabled, sms_enabled


# ------------------ ৪. সেলেনিয়াম অটোমেশন ফাংশন ------------------
def run_noon_automation(chat_id, country_code, area_code, phone_number, session_queue, proc_msg_id, cancel_event):
    status_msg = None
    driver = None
    phone_verification_attempted = False
    phone_verification_succeeded = False

    def check_cancelled():
        if cancel_event.is_set():
            raise AutomationCancelled()

    def wait_until(condition):
        def check_condition(current_driver):
            check_cancelled()
            return condition(current_driver)

        return wait.until(check_condition)

    def cancellable_sleep(seconds):
        if cancel_event.wait(seconds):
            raise AutomationCancelled()

    def delete_msg(msg_id):
        if msg_id:
            try:
                bot.delete_message(chat_id, msg_id)
            except Exception:
                pass

    def update_otp_message(text, reply_markup=None):
        nonlocal status_msg
        try:
            if status_msg is None:
                status_msg = bot.send_message(chat_id, text, parse_mode="Markdown", reply_markup=reply_markup)
                return True
            else:
                bot.edit_message_text(text, chat_id, status_msg.message_id, parse_mode="Markdown", reply_markup=reply_markup)
                return True
        except ApiTelegramException as e:
            if "message is not modified" in str(e):
                return True
            return False
        except Exception:
            return False

    chrome_options = webdriver.ChromeOptions()
    chrome_options.add_argument("--incognito")
    chrome_options.add_argument("--disable-cache")
    chrome_options.add_argument("--disable-gpu")
    chrome_options.add_argument("--window-size=1280,900")

    proxy = get_next_proxy()
    if proxy:
        clean_proxy = proxy.replace("http://", "").replace("https://", "").replace("socks5://", "").strip()
        chrome_options.add_argument(f"--proxy-server=socks5://{clean_proxy}")
        logging.info(f"SOCKS5 proxy use kora hocche: {clean_proxy}")

    try:
        signup_password = get_signup_password(country_code)
        check_cancelled()
        email_address = fetch_and_use_email()
        if email_address is None:
            raise NoUnusedEmailError("No unused email addresses remain. Ask an admin to upload more.")
        driver = webdriver.Chrome(options=chrome_options)
        wait = WebDriverWait(driver, 20, poll_frequency=0.2)
        check_cancelled()
        driver.delete_all_cookies()
        driver.get("https://account.noon.com/profile/")
        check_cancelled()

        login_btn = wait_until(
            EC.element_to_be_clickable((By.XPATH, "//span[contains(text(), 'Login/Signup')]"))
        )
        driver.execute_script("arguments[0].click();", login_btn)

        signup_tab = wait_until(
            EC.element_to_be_clickable((By.XPATH, "//button[@data-qa='sign-up' or contains(text(), 'Sign up')]"))
        )
        driver.execute_script("arguments[0].click();", signup_tab)

        email_input = wait_until(EC.presence_of_element_located((By.ID, "emailInput")))
        email_input.clear()
        email_input.send_keys(email_address)

        checkbox = wait_until(
            EC.presence_of_element_located((By.XPATH, "//span[contains(@class, 'fauxCheckbox')]"))
        )
        driver.execute_script("arguments[0].click();", checkbox)

        continue_btn = wait_until(
            EC.element_to_be_clickable((By.XPATH, "//span[contains(text(), 'Continue')]"))
        )
        driver.execute_script("arguments[0].click();", continue_btn)

        signup_password_btn = wait_until(
            EC.element_to_be_clickable((By.XPATH, "//p[contains(text(), 'Sign up using password')]"))
        )
        driver.execute_script("arguments[0].click();", signup_password_btn)

        password_input = wait_until(EC.presence_of_element_located((By.ID, "passwordInput")))
        password_input.clear()
        password_input.send_keys(signup_password)

        try:
            confirm_password_input = driver.find_element(
                By.XPATH,
                "//input[@id='confirmPasswordInput' or @name='confirmPassword' or contains(@placeholder, 'Confirm')]"
            )
            confirm_password_input.clear()
            confirm_password_input.send_keys(signup_password)
        except Exception:
            pass

        try:
            signup_btn = wait_until(
                EC.presence_of_element_located((
                    By.XPATH,
                    "//button[contains(@class, 'signupButton') or .//p[text()='Sign Up']]"
                ))
            )
            driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", signup_btn)
            cancellable_sleep(1)
            driver.execute_script("arguments[0].click();", signup_btn)
        except Exception:
            check_cancelled()
            password_input.send_keys(Keys.RETURN)

        try:
            confirm_btn = wait_until(
                EC.presence_of_element_located((By.XPATH, "//button[contains(text(), 'Confirm')]"))
            )
            driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", confirm_btn)
            cancellable_sleep(0.5)
            driver.execute_script("arguments[0].click();", confirm_btn)
        except Exception:
            check_cancelled()

        add_phone_btn = wait_until(
            EC.element_to_be_clickable((By.XPATH, "//div[contains(@class, 'hasAddAction')]//span[text()='Add']"))
        )
        driver.execute_script("arguments[0].click();", add_phone_btn)

        try:
            country_select_input = wait_until(
                EC.presence_of_element_located((
                    By.XPATH,
                    "//input[contains(@id, 'react-select') and @role='combobox']"
                ))
            )
            driver.execute_script("arguments[0].focus();", country_select_input)
            country_select_input.send_keys(country_code)
            cancellable_sleep(0.5)
            country_select_input.send_keys(Keys.ENTER)
            cancellable_sleep(0.5)

        except Exception:
            check_cancelled()
            try:
                country_btn = driver.find_element(
                    By.XPATH,
                    "//button[contains(@class, 'CountryCodeSelect')]"
                )
                driver.execute_script("arguments[0].click();", country_btn)
                cancellable_sleep(0.5)

                option = wait_until(
                    EC.element_to_be_clickable((
                        By.XPATH,
                        f"//*[contains(text(), '{country_code}')]"
                    ))
                )
                driver.execute_script("arguments[0].click();", option)
            except Exception as err:
                check_cancelled()
                print(f"Country Code Select Error: {err}")

        try:
            area_code_input = wait_until(
                EC.presence_of_element_located((By.ID, "react-select-area-code-select-input"))
            )
            driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", area_code_input)
            driver.execute_script("arguments[0].click();", area_code_input)
            cancellable_sleep(0.3)

            area_code_input.send_keys(Keys.CONTROL + "a")
            area_code_input.send_keys(Keys.BACKSPACE)
            area_code_input.send_keys(area_code)
            cancellable_sleep(0.5)

            try:
                matching_option = wait_until(
                    EC.element_to_be_clickable((
                        By.XPATH,
                        f"//div[contains(@id, 'react-select-area-code') and contains(@id, '-option') and text()='{area_code}'] | //div[contains(@class, 'option') and text()='{area_code}']"
                    ))
                )
                driver.execute_script("arguments[0].click();", matching_option)
            except Exception:
                check_cancelled()
                area_code_input.send_keys(Keys.ARROW_DOWN)
                area_code_input.send_keys(Keys.ENTER)

            cancellable_sleep(0.5)
        except Exception as ex:
            check_cancelled()
            print(f"Area Code Error: {ex}")

        phone_input = wait_until(EC.presence_of_element_located((By.XPATH, "//input[@name='primaryPhone']")))
        phone_input.clear()
        phone_input.send_keys(phone_number)
        cancellable_sleep(1)

        submit_phone_btn = wait_until(
            EC.element_to_be_clickable((By.XPATH, "//button[./span[text()='Add phone number']]"))
        )
        driver.execute_script("arguments[0].click();", submit_phone_btn)
        phone_verification_attempted = True

        wait_until(EC.presence_of_element_located((
            By.XPATH,
            "//div[contains(@class, 'inputBoxContainer') or contains(@class, 'OtpInput')] | //input[@type='tel' or @type='number']"
        )))

        delete_msg(proc_msg_id)

        last_text = ""
        last_buttons = None
        channel_mode = "DEFAULT"
        otp_error = ""

        while True:
            check_cancelled()
            attempts, countdown, wa_enabled, sms_enabled = get_otp_page_state(driver)
            timer_display = f"`{countdown}`" if countdown != "Ready" else tr(chat_id, "otp_ready")

            if otp_error:
                header = tr(chat_id, "otp_err_header", err=otp_error)
            elif channel_mode == "WHATSAPP":
                header = tr(chat_id, "otp_wa_header")
            elif channel_mode == "SMS":
                header = tr(chat_id, "otp_sms_header")
            else:
                header = tr(chat_id, "otp_default_header")

            msg_text = tr(
                chat_id,
                "otp_body",
                header=header,
                attempts=attempts,
                timer=timer_display,
            )

            inline_kb = build_otp_inline_keyboard(wa_enabled, sms_enabled)

            if msg_text != last_text or (wa_enabled, sms_enabled) != last_buttons:
                if update_otp_message(msg_text, reply_markup=inline_kb):
                    last_text = msg_text
                    last_buttons = (wa_enabled, sms_enabled)

            try:
                action, data = session_queue.get(timeout=1.0)
            except queue.Empty:
                continue

            if action == "OTP":
                otp_code, user_msg_id = data
                delete_msg(user_msg_id)
                otp_error = ""

                try:
                    otp_inputs = wait_until(
                        EC.presence_of_all_elements_located((
                            By.XPATH,
                            "//div[contains(@class, 'inputBoxContainer') or contains(@class, 'OtpInput')]//input | //input[@type='tel' or @type='number']"
                        ))
                    )

                    for i, digit in enumerate(otp_code):
                        if i < len(otp_inputs):
                            otp_inputs[i].clear()
                            otp_inputs[i].send_keys(digit)
                            driver.execute_script(
                                "arguments[0].dispatchEvent(new Event('input', { bubbles: true }));",
                                otp_inputs[i]
                            )
                            cancellable_sleep(0.1)

                    cancellable_sleep(0.5)

                    try:
                        verify_btn = driver.find_element(
                            By.XPATH,
                            "//button[.//span[translate(text(), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')='verify'] or contains(., 'verify') or contains(., 'Verify')]"
                        )
                        driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", verify_btn)
                        cancellable_sleep(0.2)
                        driver.execute_script("arguments[0].click();", verify_btn)
                    except Exception:
                        pass

                    cancellable_sleep(1.5)

                    error_text = ""
                    try:
                        error_elem = driver.find_element(
                            By.XPATH,
                            "//p[@data-qa='lbl_undefinedError' or contains(@class, 'error')]"
                        )
                        if error_elem.is_displayed() and error_elem.text.strip():
                            error_text = error_elem.text.strip()
                    except Exception:
                        error_text = ""

                    if error_text:
                        otp_error = error_text
                        try:
                            for inp in otp_inputs:
                                inp.clear()
                        except Exception:
                            pass
                        last_text = ""
                        continue
                    else:
                        phone_verification_succeeded = True
                        if status_msg:
                            delete_msg(status_msg.message_id)
                            status_msg = None

                        record_successful_account(
                            chat_id,
                            email_address,
                            signup_password,
                            f"+{area_code}{phone_number}",
                            country_code,
                        )
                        with open(SUCCESS_REPORT_FILE, "a", encoding="utf-8") as report:
                            report.write(f"{datetime.now().isoformat(timespec='seconds')}|{chat_id}\n")
                        bot.send_message(
                            chat_id,
                            tr(chat_id, "otp_verified"),
                            parse_mode="Markdown",
                            reply_markup=get_user_keyboard(chat_id),
                        )
                        time.sleep(2)
                        break

                except AutomationCancelled:
                    raise
                except Exception as ex:
                    bot.send_message(chat_id, tr(chat_id, "otp_submit_err", err=str(ex)))

            elif action == "RESEND_SMS":
                try:
                    sms_btn = driver.find_element(By.XPATH, "//button[contains(@class, 'optionButton') and (contains(., 'SMS') or contains(., 'sms'))]")
                    driver.execute_script("arguments[0].click();", sms_btn)
                    channel_mode = "SMS"
                    otp_error = ""
                    last_text = ""
                except Exception:
                    pass

            elif action == "RESEND_WHATSAPP":
                try:
                    wa_btn = driver.find_element(By.XPATH, "//button[contains(@class, 'optionButton') and (contains(., 'WhatsApp') or contains(., 'whatsapp'))]")
                    driver.execute_script("arguments[0].click();", wa_btn)
                    channel_mode = "WHATSAPP"
                    otp_error = ""
                    last_text = ""
                except Exception:
                    pass

    except AutomationCancelled:
        delete_msg(proc_msg_id)
        if status_msg:
            delete_msg(status_msg.message_id)
        bot.send_message(chat_id, tr(chat_id, "cancelled"), reply_markup=get_user_keyboard(chat_id))
    except NoUnusedEmailError as e:
        delete_msg(proc_msg_id)
        bot.send_message(chat_id, f"⚠️ {e}", reply_markup=get_user_keyboard(chat_id))
    except Exception as e:
        delete_msg(proc_msg_id)
        if status_msg:
            delete_msg(status_msg.message_id)
        bot.send_message(chat_id, tr(chat_id, "general_err", err=str(e)), reply_markup=get_user_keyboard(chat_id))

    finally:
        active_sessions.pop(chat_id, None)
        active_session_cancel_events.pop(chat_id, None)

        if phone_verification_attempted and not phone_verification_succeeded:
            try:
                record_unverified_account(
                    email_address,
                    signup_password,
                    f"+{country_code[1:]}{area_code}{phone_number}",
                    country_code,
                )
            except OSError:
                logging.exception("Could not save unverified account for chat_id=%s", chat_id)
                try:
                    bot.send_message(
                        chat_id,
                        "❌ Number verify হয়নি এমন account accounts.txt-এ save করা যায়নি।",
                    )
                except Exception:
                    logging.exception(
                        "Could not notify chat_id=%s that unverified account export failed",
                        chat_id,
                    )
        try:
            if driver is not None:
                driver.quit()
        except Exception:
            pass


# ------------------ ৫. ওনার ও অ্যাডমিন কন্ট্রোল প্যানেল ------------------

def load_ids(filename):
    if not os.path.exists(filename):
        return set()
    with open(filename, "r", encoding="utf-8") as file:
        return {int(line.strip()) for line in file if line.strip().isdigit()}


def save_ids(filename, values):
    with open(filename, "w", encoding="utf-8") as file:
        for value in sorted(values):
            file.write(f"{value}\n")


def is_primary_admin(user_id):
    return user_id in ADMIN_IDS


def is_sub_owner(user_id):
    return user_id in load_ids(SUB_OWNERS_FILE)


def is_full_owner(user_id):
    # Primary Admin এবং Sub Owner দুজনেরই A-to-Z সব অ্যাক্সেস থাকবে
    return is_primary_admin(user_id) or is_sub_owner(user_id)


def is_admin(user_id):
    return is_full_owner(user_id) or user_id in load_ids(SUB_ADMINS_FILE)


PERMISSION_LABELS = {
    "pending": "⏳ Pending Approval",
    "members": "👥 Member List & Ban",
    "broadcast": "📢 Send Broadcast",
    "workfile": "📁 Receive Work File",
    "leaderboard": "🏆 View Leaderboard",
    "bot_status": "⚙️ Bot ON/OFF",
    "logs": "📋 Server Logs",
    "emails": "📧 Email Management",
    "sub_admins": "👑 Sub-Admin Management",
    "proxies": "🌐 Proxy Management",
    "password": "🔑 Password Manage",
}


def init_permissions_db():
    columns = ", ".join(f"can_{name} INTEGER NOT NULL DEFAULT 0" for name in PERMISSION_LABELS)
    with sqlite3.connect(PERMISSIONS_DB) as connection:
        connection.execute(
            f"CREATE TABLE IF NOT EXISTS sub_admin_permissions (user_id INTEGER PRIMARY KEY, {columns})"
        )
        existing_columns = {
            row[1] for row in connection.execute("PRAGMA table_info(sub_admin_permissions)")
        }
        for name in PERMISSION_LABELS:
            column = f"can_{name}"
            if column not in existing_columns:
                connection.execute(
                    f"ALTER TABLE sub_admin_permissions ADD COLUMN {column} INTEGER NOT NULL DEFAULT 0"
                )
        connection.commit()


def test_proxy(proxy_str):
    clean_proxy = (
        proxy_str.replace("socks5://", "")
        .replace("http://", "")
        .replace("https://", "")
        .strip()
    )

    formatted_proxy = f"socks5://{clean_proxy}"
    proxies = {
        'http': formatted_proxy,
        'https': formatted_proxy
    }

    try:
        response = requests.get('http://ip-api.com/json', proxies=proxies, timeout=6)
        if response.status_code == 200:
            data = response.json()
            if data.get("status") == "success":
                country = data.get("country", "Unknown")
                ip = data.get("query", "Unknown IP")
                return True, country, ip
    except Exception:
        pass

    return False, None, None


def ensure_sub_admin_permissions(user_id):
    init_permissions_db()
    placeholders = ", ".join("?" for _ in range(len(PERMISSION_LABELS) + 1))
    values = [user_id] + [0] * len(PERMISSION_LABELS)
    with sqlite3.connect(PERMISSIONS_DB) as connection:
        connection.execute(
            f"INSERT OR IGNORE INTO sub_admin_permissions (user_id, {', '.join(f'can_{name}' for name in PERMISSION_LABELS)}) VALUES ({placeholders})",
            values,
        )
        connection.commit()


def sub_admin_can(user_id, permission):
    if is_full_owner(user_id):
        return True
    if user_id not in load_ids(SUB_ADMINS_FILE) or permission not in PERMISSION_LABELS:
        return False
    ensure_sub_admin_permissions(user_id)
    with sqlite3.connect(PERMISSIONS_DB) as connection:
        row = connection.execute(
            f"SELECT can_{permission} FROM sub_admin_permissions WHERE user_id = ?",
            (user_id,),
        ).fetchone()
    return bool(row and row[0])


def get_sub_admin_permissions(user_id):
    ensure_sub_admin_permissions(user_id)
    with sqlite3.connect(PERMISSIONS_DB) as connection:
        row = connection.execute(
            "SELECT " + ", ".join(f"can_{name}" for name in PERMISSION_LABELS) + " FROM sub_admin_permissions WHERE user_id = ?",
            (user_id,),
        ).fetchone()
    return dict(zip(PERMISSION_LABELS, row or [0] * len(PERMISSION_LABELS)))


def set_sub_admin_permission(user_id, permission, enabled):
    if permission not in PERMISSION_LABELS:
        return
    ensure_sub_admin_permissions(user_id)
    with sqlite3.connect(PERMISSIONS_DB) as connection:
        connection.execute(
            f"UPDATE sub_admin_permissions SET can_{permission} = ? WHERE user_id = ?",
            (int(enabled), user_id),
        )
        connection.commit()


def is_banned(user_id):
    return user_id in load_ids(BANNED_USERS_FILE)


def is_approved(user_id):
    return is_admin(user_id) or user_id in load_ids(APPROVED_USERS_FILE)


def load_member_details():
    details = {}
    if not os.path.exists(MEMBER_DETAILS_FILE):
        return details
    with open(MEMBER_DETAILS_FILE, "r", encoding="utf-8") as file:
        for line in file:
            parts = line.rstrip("\n").split("|", 3)
            if len(parts) >= 3 and parts[0].isdigit():
                details[int(parts[0])] = {
                    "name": parts[1],
                    "username": parts[2],
                    "joined_at": parts[3] if len(parts) == 4 else "Unknown",
                }
    return details


def save_member_details(details):
    with open(MEMBER_DETAILS_FILE, "w", encoding="utf-8") as file:
        for user_id, info in sorted(details.items()):
            file.write(f"{user_id}|{info['name']}|{info['username']}|{info.get('joined_at', 'Unknown')}\n")


def track_member(user):
    members = load_ids(MEMBERS_FILE)
    members.add(user.id)
    save_ids(MEMBERS_FILE, members)
    details = load_member_details()
    if user.id not in details:
        details[user.id] = {
            "name": (user.first_name or "Unknown").replace("|", " "),
            "username": (user.username or "None").replace("|", " "),
            "joined_at": datetime.now().isoformat(timespec="seconds"),
        }
    else:
        details[user.id]["name"] = (user.first_name or "Unknown").replace("|", " ")
        details[user.id]["username"] = (user.username or "None").replace("|", " ")
    save_member_details(details)


def add_pending_request(user_id):
    pending = load_ids(PENDING_REQUESTS_FILE)
    pending.add(user_id)
    save_ids(PENDING_REQUESTS_FILE, pending)


def remove_pending_request(user_id):
    pending = load_ids(PENDING_REQUESTS_FILE)
    pending.discard(user_id)
    save_ids(PENDING_REQUESTS_FILE, pending)


def approved_members():
    return load_ids(APPROVED_USERS_FILE) | ADMIN_IDS | load_ids(SUB_OWNERS_FILE) | load_ids(SUB_ADMINS_FILE)


def record_successful_account(chat_id, email, password, phone, country_code):
    details = load_member_details().get(chat_id, {})
    username = details.get("username", "None")
    export_file = COUNTRY_ACCOUNT_EXPORT_FILES.get(country_code)
    if export_file is None:
        raise ValueError(f"Unsupported account export country code: {country_code}")
    file_exists = os.path.isfile(export_file)
    with open(export_file, "a", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(
            file,
            fieldnames=[
                "Email",
                "Password",
                "Phone Number",
                "User Username",
                "Telegram ID",
                "Date & Time",
            ]
        )
        if not file_exists:
            writer.writeheader()
        writer.writerow({
            "Email": email,
            "Password": password,
            "Phone Number": phone,
            "User Username": f"@{username}" if username != "None" else "None",
            "Telegram ID": chat_id,
            "Date & Time": datetime.now().isoformat(timespec="seconds"),
        })


def record_unverified_account(email, password, phone, country_code):
    with open(UNVERIFIED_ACCOUNT_FILE, "a", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, delimiter="|")
        writer.writerow([
            email,
            password,
            phone,
            country_code,
            datetime.now().isoformat(timespec="seconds"),
        ])


def bot_is_on():
    if not os.path.exists(BOT_STATUS_FILE):
        return True
    with open(BOT_STATUS_FILE, "r", encoding="utf-8") as file:
        return file.read().strip().upper() != "OFF"


def set_bot_status(enabled):
    with open(BOT_STATUS_FILE, "w", encoding="utf-8") as file:
        file.write("ON" if enabled else "OFF")


# ------------------ ৫.১ Owner Control প্যানেল ও হেল্পারসমূহ ------------------

def owner_control_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=2, resize_keyboard=True)
    markup.add(
        types.KeyboardButton("Sub Owner"),
        types.KeyboardButton("CHANNEL"),
        types.KeyboardButton("SUPPORT"),
        types.KeyboardButton("WELLCOME TXT"),
    )
    markup.add(types.KeyboardButton("🔙 Main Menu"))
    return markup


def sub_owner_menu_keyboard():
    markup = types.InlineKeyboardMarkup(row_width=1)
    sub_owners = sorted(load_ids(SUB_OWNERS_FILE))
    for owner_id in sub_owners:
        markup.add(
            types.InlineKeyboardButton(
                f"🗑️ Remove Sub Owner ({owner_id})",
                callback_data=f"owner_removesub_{owner_id}",
            )
        )
    markup.add(types.InlineKeyboardButton("➕ Add Sub Owner", callback_data="owner_addsub"))
    return markup


def send_sub_owner_panel(chat_id):
    sub_owners = sorted(load_ids(SUB_OWNERS_FILE))
    details = load_member_details()
    if sub_owners:
        lines = ["🛡️ **Sub Owner Management**\n\nবর্তমান Sub Owners (A-to-Z Full Access):"]
        for oid in sub_owners:
            info = details.get(oid, {"name": "Unknown", "username": "None"})
            uname = f"@{info['username']}" if info["username"] != "None" else "None"
            lines.append(f"• `{oid}` — {info['name']} ({uname})")
    else:
        lines = ["🛡️ **Sub Owner Management**\n\nএখনো কোনো Sub Owner যুক্ত করা হয়নি।"]

    bot.send_message(
        chat_id,
        "\n".join(lines),
        parse_mode="Markdown",
        reply_markup=sub_owner_menu_keyboard(),
    )


def send_channel_settings_panel(chat_id):
    channel_chat_id = get_app_setting("required_channel_chat_id", "").strip()
    channel_link = get_app_setting("required_channel_link", "").strip()

    markup = types.InlineKeyboardMarkup(row_width=1)
    markup.add(types.InlineKeyboardButton("✏️ Set Channel Link", callback_data="owner_set_channel"))
    if channel_chat_id or channel_link:
        markup.add(types.InlineKeyboardButton("🗑️ Remove Channel", callback_data="owner_remove_channel"))

    if channel_chat_id and channel_link:
        status_text = (
            "📢 **Force Join Channel Settings**\n\n"
            f"🆔 **Channel ID:** `{channel_chat_id}`\n"
            f"🔗 **Channel Link:** {channel_link}\n\n"
            "⚠️ বটটিকে অবশ্যই ওই চ্যানেলের **Admin** করে রাখতে হবে।"
        )
    else:
        status_text = (
            "📢 **Force Join Channel Settings**\n\n"
            "বর্তমানে কোনো Force Join চ্যানেল সেট করা নেই।"
        )

    bot.send_message(chat_id, status_text, parse_mode="Markdown", reply_markup=markup)


def send_support_settings_panel(chat_id):
    support_username = get_app_setting("support_username", "").strip()

    markup = types.InlineKeyboardMarkup(row_width=1)
    markup.add(types.InlineKeyboardButton("✏️ Set Support Username", callback_data="owner_set_support"))
    if support_username:
        markup.add(types.InlineKeyboardButton("🗑️ Remove Support", callback_data="owner_remove_support"))

    if support_username:
        status_text = (
            "🛠️ **Support Admin Settings**\n\n"
            f"👤 **Current Support Admin:** `@{support_username}`\n"
            f"🔗 https://t.me/{support_username}"
        )
    else:
        status_text = (
            "🛠️ **Support Admin Settings**\n\n"
            "বর্তমানে কোনো Support Admin username সেট করা নেই।"
        )

    bot.send_message(chat_id, status_text, parse_mode="Markdown", reply_markup=markup)


def send_welcome_settings_panel(chat_id):
    custom_welcome = get_app_setting("custom_welcome_text", "").strip()

    markup = types.InlineKeyboardMarkup(row_width=1)
    markup.add(types.InlineKeyboardButton("✏️ Set Welcome Text", callback_data="owner_set_welcome"))
    if custom_welcome:
        markup.add(types.InlineKeyboardButton("🔄 Reset to Default", callback_data="owner_reset_welcome"))

    if custom_welcome:
        status_text = (
            "📝 Welcome Text Settings\n\n"
            "বর্তমান Custom Welcome Text:\n\n"
            f"{custom_welcome}"
        )
    else:
        status_text = (
            "📝 Welcome Text Settings\n\n"
            "বর্তমানে Default Welcome Text চালু আছে।\n"
            "কাস্টম টেক্সট সেট করতে নিচের বাটনে ক্লিক করুন।"
        )

    bot.send_message(chat_id, status_text, reply_markup=markup)


def receive_sub_owner_id(message):
    if not is_primary_admin(message.from_user.id):
        bot.send_message(message.chat.id, "🚫 শুধু Primary Admin এই কাজ করতে পারবে।")
        return
    raw_text = (message.text or "").strip()
    if raw_text == "❌ Cancel":
        bot.send_message(message.chat.id, "🚫 বাতিল করা হয়েছে।", reply_markup=owner_control_keyboard())
        return
    if not raw_text.isdigit():
        prompt = bot.send_message(
            message.chat.id,
            "⚠️ একটি সঠিক Telegram User ID দিন (অথবা ❌ Cancel চাপুন):",
            reply_markup=get_cancel_keyboard(message.from_user.id),
        )
        bot.register_next_step_handler(prompt, receive_sub_owner_id)
        return

    new_owner_id = int(raw_text)
    if new_owner_id in ADMIN_IDS:
        bot.send_message(
            message.chat.id,
            "ℹ️ এই ID ইতিমধ্যেই Primary Admin হিসেবে আছে।",
            reply_markup=owner_control_keyboard(),
        )
        return

    sub_owners = load_ids(SUB_OWNERS_FILE)
    sub_owners.add(new_owner_id)
    save_ids(SUB_OWNERS_FILE, sub_owners)

    banned = load_ids(BANNED_USERS_FILE)
    if new_owner_id in banned:
        banned.discard(new_owner_id)
        save_ids(BANNED_USERS_FILE, banned)

    approved = load_ids(APPROVED_USERS_FILE)
    approved.add(new_owner_id)
    save_ids(APPROVED_USERS_FILE, approved)

    bot.send_message(
        message.chat.id,
        f"✅ Sub Owner যুক্ত করা হয়েছে: `{new_owner_id}`\nএখন তার বটের A-to-Z ফুল অ্যাক্সেস রয়েছে।",
        parse_mode="Markdown",
        reply_markup=owner_control_keyboard(),
    )
    try:
        bot.send_message(
            new_owner_id,
            "🛡️ আপনাকে **Sub Owner** হিসেবে যুক্ত করা হয়েছে। এখন আপনার বটের A-to-Z সব অ্যাক্সেস রয়েছে।",
            parse_mode="Markdown",
            reply_markup=get_user_keyboard(new_owner_id),
        )
    except Exception:
        pass


def receive_channel_setting(message):
    if not is_primary_admin(message.from_user.id):
        bot.send_message(message.chat.id, "🚫 শুধু Primary Admin এই কাজ করতে পারবে।")
        return
    raw_text = (message.text or "").strip()
    if raw_text == "❌ Cancel":
        bot.send_message(message.chat.id, "🚫 বাতিল করা হয়েছে।", reply_markup=owner_control_keyboard())
        return

    chat_id_str, join_link, err = parse_channel_input(raw_text)
    if err:
        prompt = bot.send_message(
            message.chat.id,
            f"{err}\n\nআবার চেষ্টা করুন অথবা বাতিল করতে ❌ Cancel চাপুন:",
            parse_mode="Markdown",
            reply_markup=get_cancel_keyboard(message.from_user.id),
        )
        bot.register_next_step_handler(prompt, receive_channel_setting)
        return

    set_app_setting("required_channel_chat_id", chat_id_str)
    set_app_setting("required_channel_link", join_link)

    admin_warning = ""
    try:
        target = int(chat_id_str) if chat_id_str.lstrip("-").isdigit() else chat_id_str
        me = bot.get_me()
        bot_member = bot.get_chat_member(target, me.id)
        if bot_member.status not in {"administrator", "creator"}:
            admin_warning = "\n\n⚠️ **সতর্কতা:** বটটি এখনো এই চ্যানেলের Admin নয়। দয়া করে চ্যানেলে বটকে Admin করুন।"
    except Exception:
        admin_warning = "\n\n⚠️ **নোট:** বটটিকে অবশ্যই এই চ্যানেলের Admin করে রাখুন, নাহলে মেম্বার চেক কাজ করবে না।"

    bot.send_message(
        message.chat.id,
        f"✅ Force Join চ্যানেল সেট করা হয়েছে!\n\n"
        f"🆔 **Channel ID:** `{chat_id_str}`\n"
        f"🔗 **Link:** {join_link}"
        f"{admin_warning}",
        parse_mode="Markdown",
        reply_markup=owner_control_keyboard(),
    )


def receive_support_username(message):
    if not is_primary_admin(message.from_user.id):
        bot.send_message(message.chat.id, "🚫 শুধু Primary Admin এই কাজ করতে পারবে।")
        return
    raw_text = (message.text or "").strip()
    if raw_text == "❌ Cancel":
        bot.send_message(message.chat.id, "🚫 বাতিল করা হয়েছে।", reply_markup=owner_control_keyboard())
        return

    username = parse_support_username(raw_text)
    if not username:
        prompt = bot.send_message(
            message.chat.id,
            "⚠️ সঠিক Telegram username দিন (যেমন: `@username` বা `username`) অথবা ❌ Cancel চাপুন:",
            parse_mode="Markdown",
            reply_markup=get_cancel_keyboard(message.from_user.id),
        )
        bot.register_next_step_handler(prompt, receive_support_username)
        return

    set_app_setting("support_username", username)
    bot.send_message(
        message.chat.id,
        f"✅ Support Admin সেট করা হয়েছে: `@{username}`",
        parse_mode="Markdown",
        reply_markup=owner_control_keyboard(),
    )


def receive_welcome_text(message):
    if not is_primary_admin(message.from_user.id):
        bot.send_message(message.chat.id, "🚫 শুধু Primary Admin এই কাজ করতে পারবে।")
        return
    raw_text = (message.text or "").strip()
    if raw_text == "❌ Cancel":
        bot.send_message(message.chat.id, "🚫 বাতিল করা হয়েছে।", reply_markup=owner_control_keyboard())
        return
    if not raw_text:
        prompt = bot.send_message(
            message.chat.id,
            "⚠️ একটি সঠিক Welcome Text পাঠান অথবা ❌ Cancel চাপুন:",
            reply_markup=get_cancel_keyboard(message.from_user.id),
        )
        bot.register_next_step_handler(prompt, receive_welcome_text)
        return

    set_app_setting("custom_welcome_text", raw_text)
    bot.send_message(
        message.chat.id,
        "✅ Custom Welcome Text সফলভাবে সংরক্ষণ করা হয়েছে!",
        reply_markup=owner_control_keyboard(),
    )


def admin_keyboard(user_id=None):
    markup = types.ReplyKeyboardMarkup(row_width=2, resize_keyboard=True)
    full_access = user_id is None or is_full_owner(user_id)
    if full_access or sub_admin_can(user_id, "broadcast"):
        markup.add(types.KeyboardButton("📢 Broadcast"))
    if full_access or sub_admin_can(user_id, "workfile"):
        markup.add(types.KeyboardButton("📁 Receive Work File"))
    if full_access or sub_admin_can(user_id, "leaderboard"):
        markup.add(types.KeyboardButton("📊 Leaderboard"))
    if (
        full_access
        or sub_admin_can(user_id, "members")
        or sub_admin_can(user_id, "pending")
    ):
        markup.add(types.KeyboardButton("👥 Members"))
    if full_access or sub_admin_can(user_id, "bot_status"):
        markup.add(types.KeyboardButton("⚙️ Bot Status"))
    if full_access or sub_admin_can(user_id, "sub_admins"):
        markup.add(types.KeyboardButton("👑 Sub-Admins"))
    if full_access or sub_admin_can(user_id, "password"):
        markup.add(types.KeyboardButton("Password Manage"))
    if full_access or sub_admin_can(user_id, "proxies"):
        markup.add(types.KeyboardButton("🌐 Proxy Management"))
    if full_access or sub_admin_can(user_id, "logs"):
        markup.add(types.KeyboardButton("🧾 Server Logs"))
    if full_access or sub_admin_can(user_id, "emails"):
        markup.add(types.KeyboardButton("📧 Email Management"))
    markup.add(types.KeyboardButton("🔙 Main Menu"))
    return markup


def members_keyboard(user_id):
    markup = types.ReplyKeyboardMarkup(row_width=1, resize_keyboard=True)
    full_access = is_full_owner(user_id)
    if full_access or sub_admin_can(user_id, "pending"):
        markup.add(types.KeyboardButton("📋 Pending Requests"))
    if full_access or sub_admin_can(user_id, "members"):
        markup.add(
            types.KeyboardButton("🧾 Member List File"),
            types.KeyboardButton("🚫 Ban User"),
            types.KeyboardButton("✅ Unban User"),
        )
    markup.add(types.KeyboardButton("🔙 Back to Admin Control"))
    return markup


def broadcast_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=1, resize_keyboard=True)
    markup.add(
        types.KeyboardButton("📢 All Users"),
        types.KeyboardButton("📨 Specific User"),
        types.KeyboardButton("🔙 Back to Admin Control"),
    )
    return markup


def email_management_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=1, resize_keyboard=True)
    markup.add(
        types.KeyboardButton("📤 Upload Emails (.txt File)"),
        types.KeyboardButton("📊 Check Stock"),
        types.KeyboardButton("🗑 Clear Unused Mails"),
        types.KeyboardButton("🔙 Back to Admin Panel"),
    )
    return markup


def email_upload_prompt_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=1, resize_keyboard=True)
    markup.add(types.KeyboardButton("❌ Cancel Email Upload"))
    return markup


def email_clear_confirmation_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=2, resize_keyboard=True)
    markup.add(
        types.KeyboardButton("✅ Confirm Clear"),
        types.KeyboardButton("❌ Cancel Clear"),
    )
    return markup


def admin_status_keyboard():
    markup = types.InlineKeyboardMarkup(row_width=2)
    markup.add(
        types.InlineKeyboardButton("🟢 ON", callback_data="admin_status_on"),
        types.InlineKeyboardButton("🔴 OFF", callback_data="admin_status_off")
    )
    return markup


def password_manage_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=2, resize_keyboard=True)
    markup.add(
        types.KeyboardButton("🇦🇪 UAE"),
        types.KeyboardButton("🇸🇦 SA"),
        types.KeyboardButton("❌ Cancel"),
    )
    return markup


def proxy_management_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=1, resize_keyboard=True)
    markup.add(
        types.KeyboardButton("⚡ Check Live Proxies"),
        types.KeyboardButton("📤 Upload Proxies (.txt File)"),
        types.KeyboardButton("📊 Check Proxy Stock"),
        types.KeyboardButton("🗑 Clear Dead Proxies"),
        types.KeyboardButton("🗑 Clear All Proxies"),
        types.KeyboardButton("🔙 Back to Admin Control"),
    )
    return markup


def proxy_upload_prompt_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=1, resize_keyboard=True)
    markup.add(types.KeyboardButton("❌ Cancel Proxy Upload"))
    return markup


def proxy_clear_confirmation_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=2, resize_keyboard=True)
    markup.add(
        types.KeyboardButton("✅ Confirm Proxy Clear"),
        types.KeyboardButton("❌ Cancel Proxy Clear"),
    )
    return markup


def work_file_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=2, resize_keyboard=True)
    markup.add(
        types.KeyboardButton("🇦🇪 UAE"),
        types.KeyboardButton("🇸🇦 SA"),
        types.KeyboardButton("❌ Cancel"),
    )
    return markup


def work_file_type_keyboard():
    markup = types.ReplyKeyboardMarkup(row_width=2, resize_keyboard=True)
    markup.add(
        types.KeyboardButton("Success Acc"),
        types.KeyboardButton("Unverify Acc"),
        types.KeyboardButton("❌ Cancel"),
    )
    return markup


def sub_admin_management_keyboard():
    markup = types.InlineKeyboardMarkup(row_width=1)
    for user_id in sorted(load_ids(SUB_ADMINS_FILE)):
        markup.add(types.InlineKeyboardButton(f"🛠️ Manage {user_id}", callback_data=f"admin_manageperm_{user_id}"))
        markup.add(types.InlineKeyboardButton(f"🗑️ Remove {user_id}", callback_data=f"admin_removesub_{user_id}"))
    markup.add(types.InlineKeyboardButton("➕ Add Sub-Admin", callback_data="admin_addsub"))
    return markup


def permission_control_keyboard(user_id):
    permissions = get_sub_admin_permissions(user_id)
    markup = types.InlineKeyboardMarkup(row_width=2)
    for permission, label in PERMISSION_LABELS.items():
        state = "✅ ENABLED" if permissions[permission] else "❌ DISABLED"
        markup.add(types.InlineKeyboardButton(
            f"{label}: {state}",
            callback_data=f"admin_toggleperm_{user_id}_{permission}"
        ))
    markup.add(types.InlineKeyboardButton("💾 Save & Back", callback_data="admin_perm_back"))
    return markup


def send_sub_admin_management(chat_id):
    bot.send_message(
        chat_id,
        "👑 Sub-Admin Management\nSelect a Sub-admin to manage permissions:",
        reply_markup=sub_admin_management_keyboard(),
    )


def receive_sub_admin_id(message):
    if not sub_admin_can(message.from_user.id, "sub_admins") or not (message.text or "").strip().isdigit():
        bot.send_message(message.chat.id, "⚠️ একটি সঠিক Telegram User ID দিন।", reply_markup=admin_keyboard(message.from_user.id))
        return
    user_id = int(message.text.strip())
    sub_admins = load_ids(SUB_ADMINS_FILE)
    sub_admins.add(user_id)
    save_ids(SUB_ADMINS_FILE, sub_admins)
    ensure_sub_admin_permissions(user_id)
    bot.send_message(message.chat.id, f"✅ Sub-admin added: `{user_id}`", parse_mode="Markdown", reply_markup=admin_keyboard(message.from_user.id))


def member_file_documents(chat_id):
    members = sorted(load_ids(MEMBERS_FILE))
    approved = approved_members()
    pending = load_ids(PENDING_REQUESTS_FILE)
    banned = load_ids(BANNED_USERS_FILE)
    details = load_member_details()
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["User ID", "Username", "Status", "Join Date"])
    for user_id in members:
        info = details.get(user_id, {"username": "None", "joined_at": "Unknown"})
        status = "Banned" if user_id in banned else "Approved" if user_id in approved else "Pending" if user_id in pending else "Registered"
        writer.writerow([user_id, f"@{info['username']}" if info["username"] != "None" else "None", status, info["joined_at"]])
    csv_document = io.BytesIO(output.getvalue().encode("utf-8"))
    csv_document.name = "members.csv"
    bot.send_document(chat_id, csv_document)

    txt_document = io.BytesIO(output.getvalue().encode("utf-8"))
    txt_document.name = "members.txt"
    bot.send_document(chat_id, txt_document)


def send_member_list(chat_id):
    members = load_ids(MEMBERS_FILE) - ADMIN_IDS - load_ids(SUB_OWNERS_FILE)
    banned = load_ids(BANNED_USERS_FILE)
    pending = load_ids(PENDING_REQUESTS_FILE)
    approved = approved_members() - ADMIN_IDS - load_ids(SUB_OWNERS_FILE)
    details = load_member_details()
    bot.send_message(
        chat_id,
        f"👥 Members Summary\nTotal: {len(members)}\nApproved: {len(approved & members)}\nPending: {len(pending & members)}\nBanned: {len(banned & members)}"
    )
    if not members and not banned:
        bot.send_message(chat_id, "✅ No members found.")
        return
    for user_id in sorted(members):
        if user_id in banned:
            action = "✅ Unban"
            callback = f"admin_unban_{user_id}"
        else:
            action = "🚫 Ban"
            callback = f"admin_ban_{user_id}"
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton(action, callback_data=callback))
        info = details.get(user_id, {"name": "Unknown", "username": "None"})
        bot.send_message(
            chat_id,
            f"👤 {info['name']}\n🏷 @{info['username']}\n🆔 `{user_id}`",
            parse_mode="Markdown",
            reply_markup=markup
        )
    for user_id in sorted(banned - members):
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("✅ Unban", callback_data=f"admin_unban_{user_id}"))
        bot.send_message(chat_id, f"🚫 Banned ID: `{user_id}`", parse_mode="Markdown", reply_markup=markup)


def send_pending_requests(chat_id):
    requests_ids = load_ids(PENDING_REQUESTS_FILE)
    details = load_member_details()
    if not requests_ids:
        bot.send_message(chat_id, "✅ No pending requests.")
        return
    for user_id in sorted(requests_ids):
        markup = types.InlineKeyboardMarkup(row_width=2)
        markup.add(
            types.InlineKeyboardButton("✅ Accept", callback_data=f"admin_accept_{user_id}"),
            types.InlineKeyboardButton("❌ Reject", callback_data=f"admin_reject_{user_id}")
        )
        info = details.get(user_id, {"name": "Unknown", "username": "None"})
        bot.send_message(
            chat_id,
            f"👤 {info['name']}\n🏷 @{info['username']}\n🆔 {user_id}",
            reply_markup=markup
        )


@bot.message_handler(func=lambda message: message.text == "📋 Pending Requests")
def handle_pending_requests_menu(message):
    user_id = message.from_user.id
    if not is_admin(user_id):
        bot.send_message(message.chat.id, "🚫 Admin permission required.")
        return
    if not sub_admin_can(user_id, "pending"):
        bot.send_message(message.chat.id, "🚫 Pending Requests ব্যবহারের অনুমতি নেই।")
        return

    try:
        bot.send_message(
            message.chat.id,
            "📋 Pending Requests",
            reply_markup=members_keyboard(user_id),
        )
        send_pending_requests(message.chat.id)
    except Exception:
        logging.exception("Failed to show pending requests for admin %s", user_id)
        bot.send_message(
            message.chat.id,
            "❌ Pending Requests দেখানো যায়নি। Server log দেখুন।",
        )


def broadcast_message(message):
    sent = 0
    failed = 0
    recipients = approved_members() - ADMIN_IDS - load_ids(SUB_OWNERS_FILE) - load_ids(BANNED_USERS_FILE)
    for user_id in sorted(recipients):
        try:
            bot.copy_message(user_id, message.chat.id, message.message_id)
            sent += 1
        except Exception:
            failed += 1
    logging.info("admin broadcast sent=%s failed=%s", sent, failed)
    bot.send_message(message.chat.id, f"✅ Sent: {sent}\n⚠️ Failed: {failed}", reply_markup=admin_keyboard(message.from_user.id))


def send_specific_user_id(message):
    if not is_admin(message.from_user.id) or not sub_admin_can(message.from_user.id, "broadcast"):
        bot.send_message(message.chat.id, "🚫 Broadcast করার অনুমতি নেই।")
        return
    if (message.text or "").strip() == "🔙 Back to Admin Control":
        bot.send_message(message.chat.id, "🎛️ Admin Control Panel", reply_markup=admin_keyboard(message.from_user.id))
        return
    if (message.text or "").strip() == "📢 All Users":
        prompt = bot.send_message(
            message.chat.id,
            "📢 সব approved user-দের কাছে পাঠানোর message দিন:",
            reply_markup=broadcast_keyboard(),
        )
        bot.register_next_step_handler(prompt, receive_broadcast)
        return
    if (message.text or "").strip() == "📨 Specific User":
        prompt = bot.send_message(
            message.chat.id,
            "📨 নির্দিষ্ট Telegram User ID দিন:",
            reply_markup=broadcast_keyboard(),
        )
        bot.register_next_step_handler(prompt, send_specific_user_id)
        return
    if not (message.text or "").strip().isdigit():
        prompt = bot.send_message(
            message.chat.id,
            "⚠️ একটি সঠিক Telegram User ID দিন।",
            reply_markup=broadcast_keyboard(),
        )
        bot.register_next_step_handler(prompt, send_specific_user_id)
        return
    pending_admin_inputs[message.from_user.id] = int(message.text.strip())
    prompt = bot.send_message(
        message.chat.id,
        "📨 এখন ওই user-এর জন্য message পাঠান:",
        reply_markup=broadcast_keyboard(),
    )
    bot.register_next_step_handler(prompt, send_specific_user_message)


def send_specific_user_message(message):
    recipient_id = pending_admin_inputs.pop(message.from_user.id, None)
    if (
        recipient_id is None
        or not is_admin(message.from_user.id)
        or not sub_admin_can(message.from_user.id, "broadcast")
    ):
        return
    if (message.text or "").strip() == "🔙 Back to Admin Control":
        bot.send_message(message.chat.id, "🎛️ Admin Control Panel", reply_markup=admin_keyboard(message.from_user.id))
        return
    if (message.text or "").strip() in {"📢 All Users", "📨 Specific User"}:
        if (message.text or "").strip() == "📢 All Users":
            prompt = bot.send_message(
                message.chat.id,
                "📢 সব approved user-দের কাছে পাঠানোর message দিন:",
                reply_markup=broadcast_keyboard(),
            )
            bot.register_next_step_handler(prompt, receive_broadcast)
        else:
            prompt = bot.send_message(
                message.chat.id,
                "📨 নির্দিষ্ট Telegram User ID দিন:",
                reply_markup=broadcast_keyboard(),
            )
            bot.register_next_step_handler(prompt, send_specific_user_id)
        return
    try:
        bot.copy_message(recipient_id, message.chat.id, message.message_id)
        bot.send_message(message.chat.id, f"✅ Message sent to `{recipient_id}`.", parse_mode="Markdown", reply_markup=admin_keyboard(message.from_user.id))
    except Exception as exc:
        bot.send_message(
            message.chat.id,
            f"❌ Message could not be sent: `{str(exc)[:120]}`",
            parse_mode="Markdown",
            reply_markup=broadcast_keyboard(),
        )


def set_ban_from_input(message, should_ban):
    user_id = message.from_user.id
    if not is_admin(user_id) or not sub_admin_can(user_id, "members"):
        bot.send_message(message.chat.id, "🚫 Ban/Unban করার অনুমতি নেই।")
        return
    if not (message.text or "").strip().isdigit():
        bot.send_message(
            message.chat.id,
            "⚠️ একটি সঠিক Telegram User ID দিন।",
            reply_markup=members_keyboard(user_id),
        )
        return
    target_user_id = int(message.text.strip())
    if is_full_owner(target_user_id):
        bot.send_message(
            message.chat.id,
            "⚠️ Primary Admin বা Sub Owner-কে ban করা যাবে না।",
            reply_markup=members_keyboard(message.from_user.id),
        )
        return
    banned = load_ids(BANNED_USERS_FILE)
    approved = load_ids(APPROVED_USERS_FILE)
    if should_ban:
        banned.add(target_user_id)
        approved.discard(target_user_id)
        notice = "⛔ আপনাকে ব্যান করা হয়েছে।"
        result = f"🚫 Banned `{target_user_id}`"
    else:
        banned.discard(target_user_id)
        approved.add(target_user_id)
        notice = "✅ আপনার ban তুলে নেওয়া হয়েছে। এখন আপনি বট ব্যবহার করতে পারবেন।"
        result = f"✅ Unbanned `{target_user_id}`"
    save_ids(BANNED_USERS_FILE, banned)
    save_ids(APPROVED_USERS_FILE, approved)
    try:
        bot.send_message(target_user_id, notice)
    except Exception:
        pass
    bot.send_message(
        message.chat.id,
        result,
        parse_mode="Markdown",
        reply_markup=members_keyboard(message.from_user.id),
    )


def receive_ban_user_id(message):
    set_ban_from_input(message, True)


def receive_unban_user_id(message):
    set_ban_from_input(message, False)


def clear_work_files(filenames):
    for filename in filenames:
        try:
            if os.path.isfile(filename):
                os.remove(filename)
        except OSError:
            logging.exception("Could not clear work file: %s", filename)


def send_work_files(chat_id, user_id=None, account_type="success", country_code=None):
    if user_id is None or chat_id != user_id:
        logging.warning(
            "Blocked account export outside private admin chat user_id=%s chat_id=%s",
            user_id,
            chat_id,
        )
        bot.send_message(
            chat_id,
            "🔒 Account export শুধু বটের সাথে private chat-এ পাওয়া যাবে।",
        )
        return

    if account_type == "success":
        if country_code in COUNTRY_ACCOUNT_EXPORT_FILES:
            filenames = (COUNTRY_ACCOUNT_EXPORT_FILES[country_code],)
        else:
            filenames = (
                "verified_accounts.txt",
                ACCOUNT_EXPORT_FILE,
                *COUNTRY_ACCOUNT_EXPORT_FILES.values(),
            )
    elif account_type == "unverify":
        filenames = (UNVERIFIED_ACCOUNT_FILE,)
    else:
        bot.send_message(chat_id, "❌ Invalid account type selected.")
        return

    sent = False
    for filename in filenames:
        if os.path.isfile(filename):
            with open(filename, "rb") as file:
                bot.send_document(chat_id, file)
            sent = True
    if account_type == "success" and country_code is None and os.path.isfile(ACCOUNT_EXPORT_FILE):
        with open(ACCOUNT_EXPORT_FILE, "r", encoding="utf-8") as source:
            document = io.BytesIO(source.read().encode("utf-8"))
        document.name = "verified_accounts.txt"
        bot.send_document(chat_id, document)
        sent = True
    if not sent:
        bot.send_message(
            chat_id,
            "⚠️ No work files found.",
            reply_markup=admin_keyboard(user_id),
        )
        return
    if account_type == "success" and country_code in COUNTRY_ACCOUNT_EXPORT_FILES:
        clear_work_files((COUNTRY_ACCOUNT_EXPORT_FILES[country_code],))
    else:
        clear_work_files(filenames)
    bot.send_message(
        chat_id,
        "✅ Work files delivered and cleared from the server.",
        reply_markup=admin_keyboard(user_id),
    )


def send_daily_report(chat_id):
    today = datetime.now().date().isoformat()
    user_counts = Counter()
    if os.path.isfile(SUCCESS_REPORT_FILE):
        with open(SUCCESS_REPORT_FILE, "r", encoding="utf-8") as file:
            for line in file:
                date_time, user_id = line.strip().split("|", 1) if "|" in line else ("", "")
                if date_time.startswith(today):
                    user_counts[user_id] += 1
    details = load_member_details()
    lines = [f"🏆 Leaderboard\nDate: {today}\nTotal Successes: {sum(user_counts.values())}"]
    for position, (user_id, count) in enumerate(user_counts.most_common(), start=1):
        info = (
            details.get(int(user_id), {"name": "Unknown", "username": "None"})
            if user_id.isdigit()
            else {"name": "Unknown", "username": "None"}
        )
        username = info.get("username", "None")
        username_label = f"@{username}" if username != "None" else "None"
        lines.append(
            f"{position}. {info.get('name', 'Unknown')} ({username_label}) - {count}টি"
        )
    markup = types.InlineKeyboardMarkup()
    markup.add(types.InlineKeyboardButton("🗑️ Reset/Delete Leaderboard", callback_data=LEADERBOARD_RESET_CALLBACK))
    bot.send_message(chat_id, "\n".join(lines), reply_markup=markup)


def send_server_logs(chat_id):
    if not os.path.isfile(SERVER_LOG_FILE):
        bot.send_message(chat_id, "🧾 No server logs found.")
        return
    with open(SERVER_LOG_FILE, "rb") as file:
        bot.send_document(chat_id, file)
    markup = types.InlineKeyboardMarkup()
    markup.add(types.InlineKeyboardButton("🗑️ Delete Log File", callback_data="admin_delete_logs"))
    bot.send_message(chat_id, "Log file actions:", reply_markup=markup)


def receive_broadcast(message):
    user_id = message.from_user.id
    if not is_admin(user_id) or not sub_admin_can(user_id, "broadcast"):
        return
    text = (message.text or "").strip()
    if text == "🔙 Back to Admin Control":
        bot.send_message(message.chat.id, "🎛️ Admin Control Panel", reply_markup=admin_keyboard(user_id))
        return
    if text == "📨 Specific User":
        prompt = bot.send_message(
            message.chat.id,
            "📨 নির্দিষ্ট Telegram User ID দিন:",
            reply_markup=broadcast_keyboard(),
        )
        bot.register_next_step_handler(prompt, send_specific_user_id)
        return
    if text == "📢 All Users":
        prompt = bot.send_message(
            message.chat.id,
            "📢 সব approved user-দের কাছে পাঠানোর message দিন:",
            reply_markup=broadcast_keyboard(),
        )
        bot.register_next_step_handler(prompt, receive_broadcast)
        return
    broadcast_message(message)


@bot.callback_query_handler(func=lambda call: call.data.startswith("owner_"))
def handle_owner_callback(call):
    if not is_primary_admin(call.from_user.id):
        bot.answer_callback_query(call.id, "🚫 শুধু Primary Admin এই অপশন ব্যবহার করতে পারবে।", show_alert=True)
        return

    data = call.data

    if data == "owner_addsub":
        prompt = bot.send_message(
            call.message.chat.id,
            "➕ যে Telegram User ID-কে **Sub Owner** (A-to-Z Full Access) করবেন তা দিন:",
            parse_mode="Markdown",
            reply_markup=get_cancel_keyboard(call.from_user.id),
        )
        bot.register_next_step_handler(prompt, receive_sub_owner_id)
        bot.answer_callback_query(call.id)
        return

    if data.startswith("owner_removesub_"):
        target_str = data.replace("owner_removesub_", "", 1)
        if target_str.isdigit():
            target_id = int(target_str)
            sub_owners = load_ids(SUB_OWNERS_FILE)
            sub_owners.discard(target_id)
            save_ids(SUB_OWNERS_FILE, sub_owners)
            bot.edit_message_text(
                f"🗑️ Sub Owner `{target_id}` রিমুভ করা হয়েছে।",
                call.message.chat.id,
                call.message.message_id,
                parse_mode="Markdown",
            )
            bot.answer_callback_query(call.id, "Sub Owner removed")
            return

    if data == "owner_set_channel":
        prompt = bot.send_message(
            call.message.chat.id,
            "📢 Force Join চ্যানেলের লিংক পাঠান:\n\n"
            "• **পাবলিক চ্যানেল:** `@mychannel` অথবা `https://t.me/mychannel`\n"
            "• **প্রাইভেট চ্যানেল:** `-1001234567890 | https://t.me/+inviteLink`\n\n"
            "⚠️ বটটিকে অবশ্যই চ্যানেলের Admin করতে হবে। বাতিল করতে ❌ Cancel চাপুন।",
            parse_mode="Markdown",
            reply_markup=get_cancel_keyboard(call.from_user.id),
        )
        bot.register_next_step_handler(prompt, receive_channel_setting)
        bot.answer_callback_query(call.id)
        return

    if data == "owner_remove_channel":
        delete_app_setting("required_channel_chat_id")
        delete_app_setting("required_channel_link")
        bot.edit_message_text(
            "🗑️ Force Join চ্যানেল রিমুভ করা হয়েছে। এখন চ্যানেল ছাড়াই বট ব্যবহার করা যাবে।",
            call.message.chat.id,
            call.message.message_id,
        )
        bot.answer_callback_query(call.id, "Channel removed")
        return

    if data == "owner_set_support":
        prompt = bot.send_message(
            call.message.chat.id,
            "🛠️ Support Admin-এর Telegram username পাঠান (যেমন: `@adminusername` বা `adminusername`):\n"
            "বাতিল করতে ❌ Cancel চাপুন।",
            parse_mode="Markdown",
            reply_markup=get_cancel_keyboard(call.from_user.id),
        )
        bot.register_next_step_handler(prompt, receive_support_username)
        bot.answer_callback_query(call.id)
        return

    if data == "owner_remove_support":
        delete_app_setting("support_username")
        bot.edit_message_text(
            "🗑️ Support Admin রিমুভ করা হয়েছে।",
            call.message.chat.id,
            call.message.message_id,
        )
        bot.answer_callback_query(call.id, "Support removed")
        return

    if data == "owner_set_welcome":
        prompt = bot.send_message(
            call.message.chat.id,
            "📝 নতুন Welcome Text লিখে পাঠান।\n\n"
            "💡 চাইলে নিচের শর্টকোড ব্যবহার করতে পারেন:\n"
            "`{name}` — ইউজারের নাম\n"
            "`{username}` — ইউজারনেম\n"
            "`{id}` — Telegram ID\n\n"
            "বাতিল করতে ❌ Cancel চাপুন।",
            parse_mode="Markdown",
            reply_markup=get_cancel_keyboard(call.from_user.id),
        )
        bot.register_next_step_handler(prompt, receive_welcome_text)
        bot.answer_callback_query(call.id)
        return

    if data == "owner_reset_welcome":
        delete_app_setting("custom_welcome_text")
        bot.edit_message_text(
            "🔄 Welcome Text ডিফল্ট অবস্থায় রিসেট করা হয়েছে।",
            call.message.chat.id,
            call.message.message_id,
        )
        bot.answer_callback_query(call.id, "Welcome text reset")
        return

    bot.answer_callback_query(call.id)


@bot.callback_query_handler(func=lambda call: call.data.startswith("admin_"))
def handle_admin_callback(call):
    if not is_admin(call.from_user.id):
        bot.answer_callback_query(call.id, "Permission denied", show_alert=True)
        return
    parts = call.data.split("_")
    action = parts[1]
    target_id = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
    required_permissions = {
        "ban": "members", "unban": "members", "accept": "pending", "reject": "pending",
        "status": "bot_status", "reset": "leaderboard", "delete": "logs",
        "password": "password", "manageperm": "sub_admins",
        "toggleperm": "sub_admins", "addsub": "sub_admins",
        "removesub": "sub_admins", "perm": "sub_admins",
        "workfile": "workfile", "workcountry": "workfile",
    }
    if action in required_permissions and not sub_admin_can(call.from_user.id, required_permissions[action]):
        bot.answer_callback_query(call.id, "🚫 এই অপশনটি ব্যবহার করার অনুমতি মেইন Admin আপনাকে দেয়নি।", show_alert=True)
        return
    if action == "password" and target_id in {966, 971}:
        if call.message.chat.type != "private":
            bot.answer_callback_query(
                call.id,
                "Password Manage শুধু বটের private chat-এ ব্যবহার করুন।",
                show_alert=True,
            )
            return
        country_code = f"+{target_id}"
        country_name = "UAE" if target_id == 971 else "Saudi Arabia"
        prompt = bot.send_message(
            call.message.chat.id,
            f"{country_name} signup-এর নতুন password পাঠান (৮–১২৮ অক্ষর)। "
            "Password message মুছে ফেলার চেষ্টা করা হবে। বাতিল করতে ❌ Cancel চাপুন।",
            reply_markup=get_cancel_keyboard(call.from_user.id),
        )
        bot.register_next_step_handler(prompt, receive_signup_password, country_code)
        bot.answer_callback_query(call.id)
        return
    if action == "workcountry" and target_id in {966, 971}:
        if call.message.chat.type != "private":
            bot.answer_callback_query(
                call.id,
                "Work file শুধু বটের private chat-এ পাওয়া যাবে।",
                show_alert=True,
            )
            return
        country_name = "UAE" if target_id == 971 else "SA"
        user_states[call.from_user.id] = f"WAITING_WORKFILE_TYPE_{target_id}"
        bot.send_message(
            call.message.chat.id,
            f"{country_name} কোন account file নিতে চান?",
            reply_markup=work_file_type_keyboard(),
        )
        bot.answer_callback_query(call.id)
        return
    if action == "workfile" and len(parts) in {3, 4}:
        account_type = parts[2]
        if account_type not in {"success", "unverify"}:
            bot.answer_callback_query(call.id, "Invalid selection", show_alert=True)
            return
        country_code = None
        if len(parts) == 4:
            if parts[3] not in {"966", "971"}:
                bot.answer_callback_query(call.id, "Invalid country selection", show_alert=True)
                return
            country_code = f"+{parts[3]}"
        send_work_files(
            call.message.chat.id,
            call.from_user.id,
            account_type,
            country_code,
        )
        bot.answer_callback_query(call.id)
        return
    if action == "addsub":
        prompt = bot.send_message(call.message.chat.id, "➕ যে Telegram User ID-কে Sub-admin করবেন তা দিন:")
        bot.register_next_step_handler(prompt, receive_sub_admin_id)
        bot.answer_callback_query(call.id)
        return
    if action == "manageperm" and target_id is not None:
        bot.edit_message_text(
            f"👑 Managing Permissions for Sub-Admin: `{target_id}`",
            call.message.chat.id,
            call.message.message_id,
            parse_mode="Markdown",
            reply_markup=permission_control_keyboard(target_id),
        )
        bot.answer_callback_query(call.id)
        return
    if action == "removesub" and target_id is not None:
        sub_admins = load_ids(SUB_ADMINS_FILE)
        sub_admins.discard(target_id)
        save_ids(SUB_ADMINS_FILE, sub_admins)
        with sqlite3.connect(PERMISSIONS_DB) as connection:
            connection.execute("DELETE FROM sub_admin_permissions WHERE user_id = ?", (target_id,))
            connection.commit()
        bot.edit_message_text("✅ Sub-admin removed.", call.message.chat.id, call.message.message_id)
        bot.answer_callback_query(call.id)
        return
    if action == "toggleperm" and target_id is not None and len(parts) > 3:
        permission = parts[3]
        enabled = not sub_admin_can(target_id, permission)
        set_sub_admin_permission(target_id, permission, enabled)
        try:
            bot.edit_message_reply_markup(
                call.message.chat.id,
                call.message.message_id,
                reply_markup=permission_control_keyboard(target_id),
            )
        except ApiTelegramException as exc:
            if "message is not modified" not in str(exc).lower():
                raise
        bot.answer_callback_query(call.id, "Permission updated")
        return
    if action == "perm" and len(parts) > 2 and parts[2] == "back":
        bot.edit_message_text("👑 Sub-Admin Management", call.message.chat.id, call.message.message_id, reply_markup=sub_admin_management_keyboard())
        bot.answer_callback_query(call.id)
        return
    if action in {"ban", "unban"} and target_id is not None:
        banned = load_ids(BANNED_USERS_FILE)
        if action == "ban" and not is_full_owner(target_id):
            banned.add(target_id)
            approved = load_ids(APPROVED_USERS_FILE)
            approved.discard(target_id)
            save_ids(APPROVED_USERS_FILE, approved)
            bot.edit_message_text(f"🚫 Banned `{target_id}`", call.message.chat.id, call.message.message_id, parse_mode="Markdown")
            try:
                bot.send_message(target_id, "⛔ আপনাকে ব্যান করা হয়েছে।")
            except Exception:
                pass
        elif action == "unban":
            banned.discard(target_id)
            approved = load_ids(APPROVED_USERS_FILE)
            approved.add(target_id)
            save_ids(APPROVED_USERS_FILE, approved)
            bot.edit_message_text(f"✅ Unbanned `{target_id}`", call.message.chat.id, call.message.message_id, parse_mode="Markdown")
        save_ids(BANNED_USERS_FILE, banned)
    elif action in {"accept", "reject"} and target_id is not None:
        pending = load_ids(PENDING_REQUESTS_FILE)
        pending.discard(target_id)
        save_ids(PENDING_REQUESTS_FILE, pending)
        if action == "accept":
            approved = load_ids(APPROVED_USERS_FILE)
            approved.add(target_id)
            save_ids(APPROVED_USERS_FILE, approved)
            result = f"✅ Request accepted: `{target_id}`"
            notice = "✅ আপনার access request অনুমোদিত হয়েছে। এখন আপনি OTP ব্যবহার করতে পারবেন। /start চাপুন।"
        else:
            result = f"❌ Request rejected: `{target_id}`"
            notice = "❌ আপনার access request প্রত্যাখ্যান করা হয়েছে।"
        bot.edit_message_text(result, call.message.chat.id, call.message.message_id, parse_mode="Markdown")
        try:
            bot.send_message(target_id, notice)
        except Exception:
            pass
    elif action == "status":
        enabled = len(parts) > 2 and parts[2] == "on"
        set_bot_status(enabled)
        bot.edit_message_text(f"⚙️ Bot Status: **{'ON' if enabled else 'OFF'}**", call.message.chat.id, call.message.message_id, parse_mode="Markdown")
        notice = "✅ Bot service is ON." if enabled else "⚠️ Bot service is temporarily OFF."
        for user_id in sorted(load_ids(MEMBERS_FILE) - ADMIN_IDS - load_ids(SUB_OWNERS_FILE) - load_ids(BANNED_USERS_FILE)):
            try:
                bot.send_message(user_id, notice)
            except Exception:
                pass
    elif action == "reset":
        if os.path.isfile(SUCCESS_REPORT_FILE):
            os.remove(SUCCESS_REPORT_FILE)
        bot.edit_message_text("✅ Leaderboard history reset করা হয়েছে।", call.message.chat.id, call.message.message_id)
    elif action == "delete" and len(parts) > 2 and parts[2] == "logs":
        try:
            delete_server_log()
            bot.edit_message_text("✅ error.log deleted.", call.message.chat.id, call.message.message_id)
        except OSError as exc:
            bot.edit_message_text(f"❌ Log delete failed: {str(exc)[:120]}", call.message.chat.id, call.message.message_id)
    bot.answer_callback_query(call.id)


@bot.message_handler(commands=["add_subadmin", "remove_subadmin"])
def handle_subadmin_command(message):
    if not is_full_owner(message.from_user.id):
        bot.reply_to(message, "Permission denied.")
        return
    parts = message.text.split()
    if len(parts) != 2 or not parts[1].isdigit():
        bot.reply_to(message, "Use /add_subadmin ID or /remove_subadmin ID")
        return
    sub_admins = load_ids(SUB_ADMINS_FILE)
    target_id = int(parts[1])
    if message.text.startswith("/add_"):
        sub_admins.add(target_id)
        result = "✅ Sub-admin added."
    else:
        sub_admins.discard(target_id)
        with sqlite3.connect(PERMISSIONS_DB) as connection:
            connection.execute("DELETE FROM sub_admin_permissions WHERE user_id = ?", (target_id,))
            connection.commit()
        result = "✅ Sub-admin removed."
    save_ids(SUB_ADMINS_FILE, sub_admins)
    if message.text.startswith("/add_"):
        ensure_sub_admin_permissions(target_id)
    bot.reply_to(message, result, reply_markup=admin_keyboard(message.from_user.id))


def receive_signup_password(message, country_code):
    user_id = message.from_user.id
    if message.chat.type != "private" or not sub_admin_can(user_id, "password"):
        return

    try:
        bot.delete_message(message.chat.id, message.message_id)
    except ApiTelegramException:
        logging.warning("Could not delete password message from admin %s", user_id)

    password = message.text
    if password in {"❌ Cancel", "/cancel"}:
        bot.send_message(
            message.chat.id,
            "Password পরিবর্তন বাতিল করা হয়েছে।",
            reply_markup=admin_keyboard(user_id),
        )
        return
    if (
        not isinstance(password, str)
        or not 8 <= len(password) <= 128
        or password != password.strip()
    ):
        bot.send_message(
            message.chat.id,
            "❌ Password ৮–১২৮ অক্ষরের হতে হবে এবং শুরু/শেষে space রাখা যাবে না। আবার Password Manage চাপুন।",
            reply_markup=admin_keyboard(user_id),
        )
        return

    try:
        set_signup_password(country_code, password)
    except sqlite3.Error:
        logging.exception("Could not update signup password for admin %s", user_id)
        bot.send_message(
            message.chat.id,
            "❌ Password update করা যায়নি। Server log দেখুন।",
            reply_markup=admin_keyboard(user_id),
        )
        return

    bot.send_message(
        message.chat.id,
        f"✅ {'UAE' if country_code == '+971' else 'Saudi Arabia'} signup password সংরক্ষণ করা হয়েছে। "
        "এটি পরবর্তী signup থেকে ব্যবহার হবে।",
        reply_markup=admin_keyboard(user_id),
    )


@bot.message_handler(func=lambda message: message.text in {"🛡️ Owner Control", "Sub Owner", "CHANNEL", "SUPPORT", "WELLCOME TXT"})
def handle_owner_control_buttons(message):
    user_id = message.from_user.id
    if not is_primary_admin(user_id):
        bot.send_message(
            message.chat.id,
            "🚫 এই বাটনটি শুধু Primary Admin ব্যবহার করতে পারবে।",
            reply_markup=get_user_keyboard(user_id),
        )
        return

    if message.text == "🛡️ Owner Control":
        bot.send_message(
            message.chat.id,
            "🛡️ **Owner Control Panel**\nনিচের অপশনগুলো থেকে সিলেক্ট করুন:",
            parse_mode="Markdown",
            reply_markup=owner_control_keyboard(),
        )
    elif message.text == "Sub Owner":
        send_sub_owner_panel(message.chat.id)
    elif message.text == "CHANNEL":
        send_channel_settings_panel(message.chat.id)
    elif message.text == "SUPPORT":
        send_support_settings_panel(message.chat.id)
    elif message.text == "WELLCOME TXT":
        send_welcome_settings_panel(message.chat.id)


@bot.message_handler(func=lambda message: message.text in {
    "👑 Admin Control", "📢 Broadcast", "📢 All Users", "📨 Specific User", "👥 Members",
    "📁 Receive Work File", "📊 Leaderboard", "📊 Daily Report", "🧾 Member List File",
    "🚫 Ban User", "✅ Unban User", "⚙️ Bot Status", "👑 Sub-Admins", "🧾 Server Logs",
    "Password Manage",
    "🔙 Back to Admin Control",
    "📧 Email Management", "📤 Upload Emails (.txt File)", "📊 Check Stock",
    "🗑 Clear Unused Mails", "🔙 Back to Admin Panel", "✅ Confirm Clear",
    "❌ Cancel Clear", "❌ Cancel Email Upload", "🔙 Main Menu",
    "🇦🇪 UAE", "🇸🇦 SA", "Success Acc", "Unverify Acc", "❌ Cancel",
    "🌐 Proxy Management", "📤 Upload Proxies (.txt File)", "📊 Check Proxy Stock",
    "⚡ Check Live Proxies", "🗑 Clear Dead Proxies",
    "🗑 Clear All Proxies", "✅ Confirm Proxy Clear", "❌ Cancel Proxy Clear", "❌ Cancel Proxy Upload"
})
def handle_admin_buttons(message):
    user_id = message.from_user.id
    if not is_admin(user_id):
        return
    text = message.text
    selection_state = user_states.get(user_id, "")

    if text == "⚡ Check Live Proxies":
        bot.send_message(
            message.chat.id,
            "🔄 **Proxy Live Check shuru hoyeche...**\nAnugroho kore kichukhon opekkha korun.",
            parse_mode="Markdown",
            reply_markup=proxy_management_keyboard()
        )

        def start_checking():
            total, live, dead = run_proxy_health_check(max_workers=10)
            bot.send_message(
                message.chat.id,
                f"✅ **Proxy Health Check Complete!**\n\n"
                f"📁 **Total Tested:** `{total}`\n"
                f"🟢 **Live Proxies:** `{live}`\n"
                f"🔴 **Dead Proxies:** `{dead}`\n\n"
                f"💡 *Dead proxy-gulo auto 'DEAD' status-e convert hoyeche.*",
                parse_mode="Markdown",
                reply_markup=proxy_management_keyboard()
            )

        threading.Thread(target=start_checking, daemon=True).start()
        return

    if text == "🗑 Clear Dead Proxies":
        with sqlite3.connect(PERMISSIONS_DB) as connection:
            cursor = connection.execute("DELETE FROM proxies WHERE status = 'DEAD'")
            deleted_count = cursor.rowcount
            connection.commit()
        bot.send_message(
            message.chat.id,
            f"🗑️ `{deleted_count}`-ti DEAD proxy database theke muche fela hoyeche.",
            parse_mode="Markdown",
            reply_markup=proxy_management_keyboard()
        )
        return

    if (
        selection_state.startswith(("WAITING_PASSWORD_COUNTRY", "WAITING_WORKFILE_"))
        and text not in {"🇦🇪 UAE", "🇸🇦 SA", "Success Acc", "Unverify Acc", "❌ Cancel"}
    ):
        user_states.pop(user_id, None)
    required_permissions = {
        "🧾 Member List File": "members",
        "🚫 Ban User": "members", "✅ Unban User": "members", "📢 Broadcast": "broadcast",
        "📢 All Users": "broadcast", "📨 Specific User": "broadcast",
        "📁 Receive Work File": "workfile", "📊 Leaderboard": "leaderboard",
        "📊 Daily Report": "leaderboard", "⚙️ Bot Status": "bot_status", "🧾 Server Logs": "logs",
        "📧 Email Management": "emails", "📤 Upload Emails (.txt File)": "emails",
        "📊 Check Stock": "emails", "🗑 Clear Unused Mails": "emails",
        "🔙 Back to Admin Panel": "emails", "✅ Confirm Clear": "emails",
        "❌ Cancel Clear": "emails", "❌ Cancel Email Upload": "emails",
        "🇦🇪 UAE": "workfile", "🇸🇦 SA": "workfile",
        "Success Acc": "workfile", "Unverify Acc": "workfile",
        "🌐 Proxy Management": "proxies",
        "📤 Upload Proxies (.txt File)": "proxies",
        "📊 Check Proxy Stock": "proxies",
        "🗑 Clear All Proxies": "proxies",
        "✅ Confirm Proxy Clear": "proxies",
        "❌ Cancel Proxy Clear": "proxies",
        "❌ Cancel Proxy Upload": "proxies",
    }
    permission = required_permissions.get(text)
    if text == "⚙️ Bot Status" and not sub_admin_can(user_id, "bot_status"):
        bot.send_message(message.chat.id, "🚫 Bot Status ব্যবহারের অনুমতি নেই।")
        return
    if text == "👑 Sub-Admins" and not is_full_owner(user_id):
        if not sub_admin_can(user_id, "sub_admins"):
            bot.send_message(message.chat.id, "🚫 Sub-Admin Management ব্যবহারের অনুমতি নেই।")
            return
    if text == "Password Manage":
        if not sub_admin_can(user_id, "password"):
            bot.send_message(message.chat.id, "🚫 Password Manage ব্যবহারের অনুমতি নেই।")
            return
        if message.chat.type != "private":
            bot.send_message(message.chat.id, "Password Manage শুধু বটের private chat-এ ব্যবহার করুন।")
            return
        user_states[user_id] = "WAITING_PASSWORD_COUNTRY"
        bot.send_message(
            message.chat.id,
            "কোন দেশের signup password পরিবর্তন করবেন?",
            reply_markup=password_manage_keyboard(),
        )
        return
    if text == "❌ Cancel" and user_states.get(user_id, "").startswith(
        ("WAITING_PASSWORD_COUNTRY", "WAITING_WORKFILE_")
    ):
        user_states.pop(user_id, None)
        bot.send_message(
            message.chat.id,
            "কাজটি বাতিল করা হয়েছে।",
            reply_markup=admin_keyboard(user_id),
        )
        return
    if text in {"🇦🇪 UAE", "🇸🇦 SA"}:
        state = user_states.get(user_id)
        country_number = "971" if text == "🇦🇪 UAE" else "966"
        country_code = f"+{country_number}"
        if state == "WAITING_PASSWORD_COUNTRY":
            if not sub_admin_can(user_id, "password") or message.chat.type != "private":
                user_states.pop(user_id, None)
                bot.send_message(
                    message.chat.id,
                    "Password Manage ব্যবহারের অনুমতি নেই।",
                    reply_markup=admin_keyboard(user_id),
                )
                return
            user_states.pop(user_id, None)
            country_name = "UAE" if country_number == "971" else "Saudi Arabia"
            prompt = bot.send_message(
                message.chat.id,
                f"{country_name} signup-এর নতুন password পাঠান (৮–১২৮ অক্ষর)। "
                "Password message মুছে ফেলার চেষ্টা করা হবে। বাতিল করতে ❌ Cancel চাপুন।",
                reply_markup=get_cancel_keyboard(user_id),
            )
            bot.register_next_step_handler(prompt, receive_signup_password, country_code)
            return
        if state == "WAITING_WORKFILE_COUNTRY":
            if message.chat.type != "private":
                bot.send_message(
                    message.chat.id,
                    "Work file শুধু বটের private chat-এ পাওয়া যাবে।",
                    reply_markup=admin_keyboard(user_id),
                )
                user_states.pop(user_id, None)
                return
            user_states[user_id] = f"WAITING_WORKFILE_TYPE_{country_number}"
            country_name = "UAE" if country_number == "971" else "SA"
            bot.send_message(
                message.chat.id,
                f"{country_name} কোন account file নিতে চান?",
                reply_markup=work_file_type_keyboard(),
            )
            return
        return
    if text in {"Success Acc", "Unverify Acc"}:
        state = user_states.get(user_id, "")
        if not state.startswith("WAITING_WORKFILE_TYPE_"):
            return
        if not sub_admin_can(user_id, "workfile"):
            user_states.pop(user_id, None)
            bot.send_message(
                message.chat.id,
                "🚫 Work file ব্যবহারের অনুমতি নেই।",
                reply_markup=admin_keyboard(user_id),
            )
            return
        country_number = state[len("WAITING_WORKFILE_TYPE_"):]
        if country_number not in {"966", "971"}:
            user_states.pop(user_id, None)
            bot.send_message(message.chat.id, "❌ Invalid country selection.")
            return
        user_states.pop(user_id, None)
        account_type = "success" if text == "Success Acc" else "unverify"
        send_work_files(
            message.chat.id,
            user_id,
            account_type,
            f"+{country_number}",
        )
        return

    if text == "🌐 Proxy Management":
        bot.send_message(
            message.chat.id,
            "🌐 Proxy Management Panel\n\nনিচের যেকোনো একটি অপশন সিলেক্ট করুন:",
            reply_markup=proxy_management_keyboard(),
        )
        return

    if text == "📤 Upload Proxies (.txt File)":
        user_states[user_id] = "WAITING_PROXY_FILE"
        bot.send_message(
            message.chat.id,
            "📤 অনুগ্রহ করে প্রতি লাইনে একটি করে প্রক্সি (Format: `ip:port` বা `user:pass@ip:port`) থাকা `.txt` ফাইলটি পাঠান।",
            reply_markup=proxy_upload_prompt_keyboard(),
        )
        return

    if text == "📊 Check Proxy Stock":
        with sqlite3.connect(PERMISSIONS_DB) as connection:
            total_count = connection.execute("SELECT COUNT(*) FROM proxies").fetchone()[0]
            active_count = connection.execute("SELECT COUNT(*) FROM proxies WHERE status = 'ACTIVE'").fetchone()[0]
        bot.send_message(
            message.chat.id,
            "📊 Proxy Stock Status\n\n"
            f"🟢 Active Proxies: {active_count:,}\n"
            f"📁 Total Proxies: {total_count:,}",
            reply_markup=proxy_management_keyboard(),
        )
        return

    if text == "🗑 Clear All Proxies":
        bot.send_message(
            message.chat.id,
            "⚠️ নিশ্চিত করুন: সব প্রক্সি স্থায়ীভাবে মুছে ফেলা হবে।",
            reply_markup=proxy_clear_confirmation_keyboard(),
        )
        return

    if text == "✅ Confirm Proxy Clear":
        with sqlite3.connect(PERMISSIONS_DB) as connection:
            cursor = connection.execute("DELETE FROM proxies")
            deleted_count = cursor.rowcount
            connection.commit()
        bot.send_message(
            message.chat.id,
            f"🗑️ {deleted_count:,} টি প্রক্সি মুছে ফেলা হয়েছে।",
            reply_markup=proxy_management_keyboard(),
        )
        return

    if text in {"❌ Cancel Proxy Clear", "❌ Cancel Proxy Upload"}:
        user_states.pop(user_id, None)
        bot.send_message(
            message.chat.id,
            "🌐 Proxy Management Panel",
            reply_markup=proxy_management_keyboard(),
        )
        return

    if permission and not sub_admin_can(user_id, permission):
        bot.send_message(message.chat.id, "🚫 এই অপশনটি ব্যবহার করার অনুমতি মেইন Admin আপনাকে দেয়নি।")
        return
    if text == "👥 Members":
        if not (sub_admin_can(user_id, "members") or sub_admin_can(user_id, "pending")):
            bot.send_message(message.chat.id, "🚫 Members menu ব্যবহারের অনুমতি নেই।")
            return
        bot.send_message(
            message.chat.id,
            "👥 Members Control Panel\nনিচের অপশনগুলো থেকে একটি বেছে নিন:",
            reply_markup=members_keyboard(user_id),
        )
        return
    if text == "🔙 Back to Admin Control":
        bot.send_message(
            message.chat.id,
            "🎛️ Admin Control Panel",
            reply_markup=admin_keyboard(user_id),
        )
        return
    if text == "📢 Broadcast":
        bot.send_message(
            message.chat.id,
            "📢 Broadcast Panel\nকাদের কাছে পাঠাতে চান সিলেক্ট করুন:",
            reply_markup=broadcast_keyboard(),
        )
        return
    if text == "📢 All Users":
        prompt = bot.send_message(
            message.chat.id,
            "📢 সব approved user-দের কাছে পাঠানোর message দিন:",
            reply_markup=broadcast_keyboard(),
        )
        bot.register_next_step_handler(prompt, receive_broadcast)
        return
    if text == "📨 Specific User":
        prompt = bot.send_message(
            message.chat.id,
            "📨 নির্দিষ্ট Telegram User ID দিন:",
            reply_markup=broadcast_keyboard(),
        )
        bot.register_next_step_handler(prompt, send_specific_user_id)
        return
    if text == "📧 Email Management":
        bot.send_message(
            message.chat.id,
            "📧 Email Management Panel\n\nনিচের যেকোনো একটি অপশন সিলেক্ট করুন:",
            reply_markup=email_management_keyboard(),
        )
        return
    if text == "📤 Upload Emails (.txt File)":
        user_states[user_id] = "WAITING_EMAIL_FILE"
        bot.send_message(
            message.chat.id,
            "📤 অনুগ্রহ করে প্রতি লাইনে একটি করে ইমেইল থাকা `.txt` ফাইলটি পাঠান।",
            reply_markup=email_upload_prompt_keyboard(),
        )
        return
    if text == "📊 Check Stock":
        with sqlite3.connect(PERMISSIONS_DB) as connection:
            unused_count = connection.execute(
                "SELECT COUNT(*) FROM emails WHERE status = 'UNUSED'"
            ).fetchone()[0]
            used_count = connection.execute(
                "SELECT COUNT(*) FROM emails WHERE status = 'USED'"
            ).fetchone()[0]
        bot.send_message(
            message.chat.id,
            "📊 Email Stock Status\n\n"
            f"🔹 Unused Emails: {unused_count:,}\n"
            f"🔸 Used Emails: {used_count:,}\n"
            f"📁 Total: {unused_count + used_count:,}",
            reply_markup=email_management_keyboard(),
        )
        return
    if text == "🗑 Clear Unused Mails":
        bot.send_message(
            message.chat.id,
            "⚠️ নিশ্চিত করুন: সব UNUSED email স্থায়ীভাবে মুছে ফেলা হবে।",
            reply_markup=email_clear_confirmation_keyboard(),
        )
        return
    if text == "✅ Confirm Clear":
        with sqlite3.connect(PERMISSIONS_DB) as connection:
            cursor = connection.execute("DELETE FROM emails WHERE status = 'UNUSED'")
            deleted_count = cursor.rowcount
            connection.commit()
        bot.send_message(
            message.chat.id,
            f"🗑️ {deleted_count:,} টি UNUSED email মুছে ফেলা হয়েছে।",
            reply_markup=email_management_keyboard(),
        )
        return
    if text == "❌ Cancel Clear":
        bot.send_message(
            message.chat.id,
            "📧 Email Management Panel\n\nনিচের যেকোনো একটি অপশন সিলেক্ট করুন:",
            reply_markup=email_management_keyboard(),
        )
        return
    if text == "❌ Cancel Email Upload":
        user_states.pop(user_id, None)
        bot.send_message(
            message.chat.id,
            "📧 Email Management Panel\n\nনিচের যেকোনো একটি অপশন সিলেক্ট করুন:",
            reply_markup=email_management_keyboard(),
        )
        return
    if text == "🔙 Back to Admin Panel":
        user_states.pop(user_id, None)
        bot.send_message(
            message.chat.id,
            "🎛️ Admin Control Panel",
            reply_markup=admin_keyboard(user_id),
        )
        return
    if text == "👑 Admin Control":
        bot.send_message(message.chat.id, "🎛️ Admin Control Panel", reply_markup=admin_keyboard(user_id))
    elif text == "🧾 Member List File":
        member_file_documents(message.chat.id)
        bot.send_message(
            message.chat.id,
            "👥 Members menu:",
            reply_markup=members_keyboard(user_id),
        )
    elif text == "🚫 Ban User":
        prompt = bot.send_message(
            message.chat.id,
            "🚫 যে User ID ban করবেন তা দিন:",
            reply_markup=members_keyboard(user_id),
        )
        bot.register_next_step_handler(prompt, receive_ban_user_id)
    elif text == "✅ Unban User":
        prompt = bot.send_message(
            message.chat.id,
            "✅ যে User ID unban করবেন তা দিন:",
            reply_markup=members_keyboard(user_id),
        )
        bot.register_next_step_handler(prompt, receive_unban_user_id)
    elif text == "📁 Receive Work File":
        if message.chat.id != user_id:
            bot.send_message(
                message.chat.id,
                "🔒 Account export শুধু বটের সাথে private chat-এ পাওয়া যাবে।",
            )
            return
        user_states[user_id] = "WAITING_WORKFILE_COUNTRY"
        bot.send_message(
            message.chat.id,
            "কোন account file নিতে চান?",
            reply_markup=work_file_keyboard(),
        )
    elif text in {"📊 Leaderboard", "📊 Daily Report"}:
        send_daily_report(message.chat.id)
    elif text == "⚙️ Bot Status":
        bot.send_message(message.chat.id, f"⚙️ Current status: {'ON' if bot_is_on() else 'OFF'}", reply_markup=admin_status_keyboard())
    elif text == "👑 Sub-Admins":
        send_sub_admin_management(message.chat.id)
    elif text == "🧾 Server Logs":
        send_server_logs(message.chat.id)
    elif text == "🔙 Main Menu":
        bot.send_message(message.chat.id, "🔙 Main Menu", reply_markup=get_user_keyboard(user_id))


# --- 1. Email Document Upload Handler ---
@bot.message_handler(content_types=["document"], func=lambda msg: user_states.get(msg.from_user.id) == "WAITING_EMAIL_FILE")
def handle_email_document(message):
    user_id = message.from_user.id
    if not is_admin(user_id) or not sub_admin_can(user_id, "emails"):
        return

    file_name = message.document.file_name or ""
    if not file_name.lower().endswith(".txt"):
        bot.reply_to(message, "❌ Shudhu `.txt` file allowed.")
        return

    try:
        file_info = bot.get_file(message.document.file_id)
        downloaded_file = bot.download_file(file_info.file_path)
        content = downloaded_file.decode("utf-8-sig")
        email_list = [line.strip() for line in content.splitlines() if line.strip()]

        added_count = 0
        duplicate_count = 0
        invalid_count = 0
        with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
            for email in email_list:
                if len(email) > 254 or EMAIL_ADDRESS_PATTERN.fullmatch(email) is None:
                    invalid_count += 1
                    continue
                cursor = connection.execute(
                    "INSERT OR IGNORE INTO emails (email, status) VALUES (?, 'UNUSED')",
                    (email,),
                )
                if cursor.rowcount == 1:
                    added_count += 1
                else:
                    duplicate_count += 1
            connection.commit()

        user_states.pop(user_id, None)
        bot.reply_to(
            message,
            "✅ Email Import Complete!\n\n"
            f"📥 Added: {added_count:,}\n"
            f"⚠️ Duplicates Skipped: {duplicate_count:,}\n"
            f"❌ Invalid Lines Skipped: {invalid_count:,}",
            reply_markup=email_management_keyboard()
        )
    except Exception:
        logging.exception("Email import failed for admin %s", user_id)
        bot.reply_to(message, "❌ File process kora jayni.")


@bot.callback_query_handler(func=lambda call: call.data == "check_live_proxies")
def handle_live_checker(call):
    chat_id = call.message.chat.id
    msg = bot.send_message(chat_id, "⏳ প্রক্সি টেস্ট করা হচ্ছে, অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন...")

    try:
        with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
            cursor = connection.cursor()
            cursor.execute("SELECT id, proxy_str FROM proxies WHERE status = 'ACTIVE' ORDER BY id ASC")
            proxies = cursor.fetchall()

        if not proxies:
            bot.edit_message_text("❌ ডাটাবেজে কোনো অ্যাক্টিভ প্রক্সি পাওয়া যায়নি।", chat_id, msg.message_id)
            return

        report = "📊 **Proxy Live Check Report**\n\n"
        live_count = 0
        dead_count = 0

        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as executor:
            future_to_proxy = {executor.submit(test_proxy, proxy[1]): proxy for proxy in proxies}

            for future in concurrent.futures.as_completed(future_to_proxy):
                proxy_data = future_to_proxy[future]
                proxy_id, proxy_str = proxy_data[0], proxy_data[1]

                is_live, country, ip = future.result()

                if is_live:
                    live_count += 1
                    report += f"✅ **#{proxy_id}** | `{ip}`\n📍 **Country:** {country}\n\n"
                else:
                    dead_count += 1
                    report += f"❌ **#{proxy_id}** | `{proxy_str}` -> **DEAD**\n\n"

        summary = f"**মোট চেক করা হয়েছে:** {len(proxies)} টি\n🟢 **Live:** {live_count} টি\n🔴 **Dead:** {dead_count} টি\n\n"
        final_text = summary + report

        if len(final_text) > 4000:
            final_text = final_text[:3900] + "\n\n...আরো প্রক্সি রিপোর্ট সংক্ষেপ করা হয়েছে।"

        bot.edit_message_text(final_text, chat_id, msg.message_id, parse_mode="HTML")

    except Exception as e:
        logging.error(f"Live checker error: {e}")
        bot.edit_message_text("❌ প্রক্সি চেক করার সময় একটি সমস্যা হয়েছে।", chat_id, msg.message_id)


# --- 2. Proxy Document Upload Handler ---
@bot.message_handler(content_types=["document"], func=lambda msg: user_states.get(msg.from_user.id) == "WAITING_PROXY_FILE")
def handle_proxy_document(message):
    user_id = message.from_user.id
    if not is_admin(user_id) or not sub_admin_can(user_id, "proxies"):
        return

    file_name = message.document.file_name or ""
    if not file_name.lower().endswith(".txt"):
        bot.reply_to(message, "❌ Shudhu `.txt` file allowed.")
        return

    try:
        file_info = bot.get_file(message.document.file_id)
        downloaded_file = bot.download_file(file_info.file_path)
        content = downloaded_file.decode("utf-8-sig")

        raw_lines = [line.strip() for line in content.splitlines() if line.strip()]
        proxy_list = []
        for line in raw_lines:
            clean_line = line.replace("http://", "").replace("https://", "").strip()
            if clean_line:
                proxy_list.append(clean_line)

        added_count = 0
        duplicate_count = 0

        with sqlite3.connect(PERMISSIONS_DB, timeout=10) as connection:
            for proxy in proxy_list:
                cursor = connection.execute(
                    "INSERT OR IGNORE INTO proxies (proxy_str, status) VALUES (?, 'ACTIVE')",
                    (proxy,),
                )
                if cursor.rowcount == 1:
                    added_count += 1
                else:
                    duplicate_count += 1
            connection.commit()

        user_states.pop(user_id, None)
        bot.reply_to(
            message,
            "✅ Proxy Import Complete!\n\n"
            f"📥 Added: {added_count:,}\n"
            f"⚠️ Duplicates Skipped: {duplicate_count:,}",
            reply_markup=proxy_management_keyboard()
        )
    except Exception as e:
        logging.exception("Proxy import failed for admin %s", user_id)
        bot.reply_to(message, f"❌ File process kora jayni: {str(e)}")


# ------------------ ৬. টেলিগ্রাম বট হ্যান্ডলারসমূহ ------------------

def format_welcome_text(user_id):
    custom_welcome = get_app_setting("custom_welcome_text", "").strip()
    if not custom_welcome:
        return tr(user_id, "welcome"), True

    details = load_member_details().get(user_id, {})
    name = details.get("name", "User")
    raw_username = details.get("username", "None")
    username = f"@{raw_username}" if raw_username and raw_username != "None" else "None"

    rendered = (
        custom_welcome
        .replace("{name}", name)
        .replace("{username}", username)
        .replace("{id}", str(user_id))
    )
    return rendered, False


def deliver_post_language_menu(chat_id, user_id):
    if not is_user_in_required_channel(user_id):
        send_force_join_prompt(chat_id, user_id)
        return

    if not is_approved(user_id):
        add_pending_request(user_id)
        bot.send_message(chat_id, tr(user_id, "pending_approval"))
        markup = types.InlineKeyboardMarkup(row_width=2)
        markup.add(
            types.InlineKeyboardButton("✅ Accept", callback_data=f"admin_accept_{user_id}"),
            types.InlineKeyboardButton("❌ Reject", callback_data=f"admin_reject_{user_id}")
        )
        details = load_member_details().get(user_id, {})
        name = details.get("name", "Unknown")
        username = details.get("username", "None")
        for admin_id in ADMIN_IDS | load_ids(SUB_OWNERS_FILE) | load_ids(SUB_ADMINS_FILE):
            try:
                bot.send_message(
                    admin_id,
                    f"🔔 New access request\n👤 {name}\n🏷 @{username}\n🆔 `{user_id}`",
                    parse_mode="Markdown",
                    reply_markup=markup
                )
            except Exception:
                pass
        return

    if not bot_is_on() and not is_admin(user_id):
        bot.send_message(chat_id, tr(user_id, "bot_offline"))
        return

    welcome_text, use_markdown = format_welcome_text(user_id)
    try:
        bot.send_message(
            chat_id,
            welcome_text,
            parse_mode="Markdown" if use_markdown else None,
            reply_markup=get_user_keyboard(user_id),
        )
    except ApiTelegramException:
        bot.send_message(
            chat_id,
            welcome_text,
            reply_markup=get_user_keyboard(user_id),
        )


@bot.message_handler(commands=['start'])
def send_welcome(message):
    user_id = message.from_user.id
    if is_banned(user_id):
        bot.send_message(message.chat.id, tr(user_id, "banned"))
        return
    track_member(message.from_user)

    if not is_user_in_required_channel(user_id):
        send_force_join_prompt(message.chat.id, user_id)
        return

    bot.send_message(
        message.chat.id,
        tr(user_id, "choose_lang"),
        reply_markup=get_language_keyboard(),
    )


@bot.callback_query_handler(func=lambda call: call.data == "check_channel_join")
def handle_channel_join_verify(call):
    user_id = call.from_user.id
    chat_id = call.message.chat.id

    if is_banned(user_id):
        bot.answer_callback_query(call.id, tr(user_id, "banned"), show_alert=True)
        return

    if not is_user_in_required_channel(user_id):
        bot.answer_callback_query(call.id, tr(user_id, "not_joined_alert"), show_alert=True)
        return

    bot.answer_callback_query(call.id, tr(user_id, "joined_success"))
    try:
        bot.edit_message_text(
            tr(user_id, "joined_success"),
            chat_id,
            call.message.message_id,
        )
    except Exception:
        pass

    bot.send_message(
        chat_id,
        tr(user_id, "choose_lang"),
        reply_markup=get_language_keyboard(),
    )


@bot.callback_query_handler(func=lambda call: call.data.startswith("lang_"))
def handle_language_selection(call):
    user_id = call.from_user.id
    chat_id = call.message.chat.id
    lang_code = call.data.replace("lang_", "", 1)

    if is_banned(user_id):
        bot.answer_callback_query(call.id, tr(user_id, "banned"), show_alert=True)
        return

    if not is_user_in_required_channel(user_id):
        bot.answer_callback_query(call.id, tr(user_id, "not_joined_alert"), show_alert=True)
        send_force_join_prompt(chat_id, user_id)
        return

    if lang_code not in SUPPORTED_LANGUAGES:
        lang_code = "bn"

    set_user_language(user_id, lang_code)
    bot.answer_callback_query(call.id, SUPPORTED_LANGUAGES[lang_code])

    try:
        bot.edit_message_text(
            tr(user_id, "lang_selected"),
            chat_id,
            call.message.message_id,
            parse_mode="Markdown",
        )
    except Exception:
        pass

    deliver_post_language_menu(chat_id, user_id)


@bot.message_handler(func=lambda message: message.text == "Support")
def handle_user_support_button(message):
    user_id = message.from_user.id
    if is_banned(user_id):
        bot.send_message(message.chat.id, tr(user_id, "banned"))
        return
    if not is_user_in_required_channel(user_id):
        send_force_join_prompt(message.chat.id, user_id)
        return

    support_username = get_app_setting("support_username", "").strip()
    if not support_username:
        bot.send_message(
            message.chat.id,
            tr(user_id, "support_not_set"),
            reply_markup=get_user_keyboard(user_id),
        )
        return

    markup = types.InlineKeyboardMarkup(row_width=1)
    markup.add(
        types.InlineKeyboardButton(
            f"💬 @{support_username}",
            url=f"https://t.me/{support_username}",
        )
    )
    bot.send_message(
        message.chat.id,
        tr(user_id, "support_msg"),
        reply_markup=markup,
    )


@bot.message_handler(func=lambda message: message.text == "Send Otp")
def ask_phone_number(message):
    user_id = message.from_user.id
    if is_banned(user_id):
        bot.send_message(message.chat.id, tr(user_id, "banned"))
        return
    if not is_user_in_required_channel(user_id):
        send_force_join_prompt(message.chat.id, user_id)
        return
    if not is_approved(user_id):
        bot.send_message(message.chat.id, tr(user_id, "need_approval"))
        return
    if not bot_is_on() and not is_admin(user_id):
        bot.send_message(message.chat.id, tr(user_id, "bot_unavailable"))
        return
    if message.chat.id in active_sessions:
        bot.send_message(message.chat.id, tr(user_id, "already_running"), reply_markup=get_cancel_keyboard(user_id))
        return

    msg = bot.send_message(
        message.chat.id,
        tr(user_id, "ask_phone"),
        parse_mode="Markdown",
        reply_markup=get_cancel_keyboard(user_id)
    )
    bot.register_next_step_handler(msg, process_phone_and_run)


def process_phone_and_run(message):
    user_id = message.from_user.id
    user_input = (message.text or "").strip()

    if user_input == "❌ Cancel":
        bot.send_message(message.chat.id, tr(user_id, "cancelled"), reply_markup=get_user_keyboard(user_id))
        return

    if not is_user_in_required_channel(user_id):
        send_force_join_prompt(message.chat.id, user_id)
        return

    country_code, area_code, phone_number = parse_phone(user_input)

    if not country_code or not area_code or not phone_number:
        bot.send_message(
            message.chat.id,
            tr(user_id, "invalid_phone"),
            parse_mode="Markdown",
            reply_markup=get_user_keyboard(user_id)
        )
        return

    proc_msg = bot.send_message(
        message.chat.id,
        tr(user_id, "processing"),
        parse_mode="Markdown",
        reply_markup=get_cancel_keyboard(user_id)
    )

    session_queue = queue.Queue()
    cancel_event = threading.Event()
    active_session_cancel_events[message.chat.id] = cancel_event
    active_sessions[message.chat.id] = session_queue

    threading.Thread(
        target=run_noon_automation,
        args=(message.chat.id, country_code, area_code, phone_number, session_queue, proc_msg.message_id, cancel_event)
    ).start()


# ইনলাইন বাটন হ্যান্ডলার
@bot.callback_query_handler(func=lambda call: True)
def handle_inline_callback(call):
    chat_id = call.message.chat.id
    if chat_id in active_sessions:
        session_queue = active_sessions[chat_id]
        if call.data == "resend_wa":
            bot.answer_callback_query(call.id, "💬 WhatsApp-এ OTP পুনরায় পাঠানো হচ্ছে...", show_alert=False)
            session_queue.put(("RESEND_WHATSAPP", None))
        elif call.data == "resend_sms":
            bot.answer_callback_query(call.id, "📲 SMS-এ OTP পুনরায় পাঠানো হচ্ছে...", show_alert=False)
            session_queue.put(("RESEND_SMS", None))
        elif call.data == "cancel_process":
            bot.answer_callback_query(call.id, "বাতিল করা হচ্ছে...")
            if chat_id in active_session_cancel_events:
                active_session_cancel_events[chat_id].set()
    else:
        bot.answer_callback_query(call.id, "⚠️ সক্রিয় কোনো প্রসেস নেই!", show_alert=True)


# সাধারণ টেক্সট / ওটিপি / ক্যানসেল হ্যান্ডলার
@bot.message_handler(func=lambda message: message.chat.id in active_sessions)
def handle_active_session_input(message):
    chat_id = message.chat.id
    user_id = message.from_user.id
    text = (message.text or "").strip()
    session_queue = active_sessions[chat_id]

    if text == "❌ Cancel":
        active_session_cancel_events[chat_id].set()
    elif text.isdigit() and len(text) == 6:
        session_queue.put(("OTP", (text, message.message_id)))
    else:
        bot.send_message(
            chat_id,
            tr(user_id, "prompt_6digit"),
            parse_mode="Markdown",
            reply_markup=get_cancel_keyboard(user_id)
        )


print("টেলিগ্রাম বট চালু রয়েছে...")
bot.infinity_polling()