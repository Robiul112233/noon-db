import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OwnerOnlyError, PremiumEngine, ValidationError } from './src/lib/premiumEngine.ts';
import { verifyGatewayTransactionServerSide, verifyStripeWebhookSignature } from './src/lib/paymentGateways.ts';
import { buildIntegratedBotFiles, getIntegrationCheckpoints } from './src/lib/botIntegration.ts';
import {
  exportSnapshotFromPostgres,
  listPostgresSnapshots,
  listSnapshotFilesFromPostgres,
  resolveSafePostgresDsn,
  saveProjectSnapshotToPostgres,
} from './src/lib/postgresVault.ts';
import type { PaymentMode, PromoDiscountType, SubscriptionStatus } from './src/types/premium.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || process.env.APP_PORT || 3000);
const DB_PATH = process.env.PREMIUM_DB_PATH || path.join(__dirname, 'data', 'sub_admin_permissions.db');
const BACKUP_DIR = path.join(__dirname, 'data', 'backups');

const engine = new PremiumEngine(DB_PATH, [6864515052], BACKUP_DIR);
engine.seedDemoWorkspace();

function getActorId(req: express.Request): number {
  const raw = req.header('x-actor-id');
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

function parsePositiveIntParam(value: string, fieldName = 'ID'): number {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw new ValidationError(`Invalid ${fieldName}. Must be a positive integer.`);
  }
  return num;
}

function handleApiError(res: express.Response, err: unknown): void {
  if (err instanceof OwnerOnlyError) {
    res.status(403).json({ error: err.message, code: 'OWNER_ONLY' });
    return;
  }
  if (err instanceof ValidationError) {
    res.status(400).json({ error: err.message, code: 'VALIDATION_ERROR' });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: msg, code: 'SERVER_ERROR' });
}

async function startServer() {
  const app = express();

  // Stripe Server-to-Server Webhook requires exact raw payload bytes for HMAC verification
  app.post(
    '/api/payments/webhook/STRIPE',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req, res) => {
      try {
        const sigHeader = req.header('stripe-signature') || '';
        const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
        const rawPayload = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
        const verification = verifyStripeWebhookSignature(rawPayload, sigHeader, webhookSecret);
        if (!verification.valid) {
          engine.emitPaymentNotification(
            'OWNER',
            null,
            'SUSPICIOUS_ACTIVITY',
            null,
            'Stripe Webhook Signature Rejected',
            verification.reason || 'HMAC signature mismatch on /api/payments/webhook/STRIPE',
          );
          res.status(400).json({ error: verification.reason || 'Invalid signature' });
          return;
        }

        const event = JSON.parse(rawPayload.toString('utf-8')) as {
          id?: string;
          type?: string;
          data?: { object?: Record<string, unknown> };
        };
        const obj = event.data?.object || {};
        if (
          event.type === 'checkout.session.completed' ||
          event.type === 'checkout.session.async_payment_succeeded'
        ) {
          if (obj.payment_status === 'paid') {
            const meta = (obj.metadata as Record<string, unknown> | undefined) || {};
            const paymentCode = String(meta.payment_code || obj.client_reference_id || '');
            const externalTxId = String(obj.payment_intent || obj.id || '');
            const verifiedAmount = Number(obj.amount_total || 0) / 100;
            const verifiedCurrency = String(obj.currency || 'USD').toUpperCase();
            if (paymentCode && externalTxId) {
              engine.completeVerifiedAutomaticPayment({
                paymentCode,
                externalTxId,
                verifiedAmount,
                verifiedCurrency,
                gatewayCode: 'STRIPE',
                rawMeta: { eventId: event.id, eventType: event.type },
              });
            }
          }
        }
        res.json({ received: true });
      } catch (err) {
        handleApiError(res, err);
      }
    },
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // SSLCommerz Server-to-Server IPN Webhook (verifies via validationserverAPI.php, never trusts client alone)
  app.post('/api/payments/webhook/SSLCOMMERZ', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const paymentCode = String(body.tran_id || '').trim();
      const valId = String(body.val_id || '').trim();
      if (!paymentCode || !valId) {
        res.status(400).json({ error: 'Missing tran_id or val_id.' });
        return;
      }
      const gateway = engine.getPaymentGateway('SSLCOMMERZ');
      if (!gateway) {
        res.status(404).json({ error: 'SSLCOMMERZ gateway not configured.' });
        return;
      }
      const verified = await verifyGatewayTransactionServerSide(gateway, {
        paymentCode,
        valId,
      });
      if (!verified.verifiedPaid) {
        res.status(400).json({ error: `SSLCommerz validation returned ${verified.status}` });
        return;
      }
      const result = engine.completeVerifiedAutomaticPayment({
        paymentCode,
        externalTxId: verified.externalTxId,
        verifiedAmount: verified.amount,
        verifiedCurrency: verified.currency,
        gatewayCode: 'SSLCOMMERZ',
        rawMeta: verified.rawSummary,
      });
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Redirect return URLs NEVER activate subscriptions directly — redirect to SPA for server-side check
  app.get('/payment/success', (req, res) => {
    const code = encodeURIComponent(String(req.query.payment_code || ''));
    const sessionId = encodeURIComponent(String(req.query.session_id || ''));
    res.redirect(`/?payment_return=success&payment_code=${code}&session_id=${sessionId}`);
  });

  app.get('/payment/cancel', (req, res) => {
    const code = encodeURIComponent(String(req.query.payment_code || ''));
    res.redirect(`/?payment_return=cancel&payment_code=${code}`);
  });

  // Health & session identity
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ownerIds: Array.from(engine.ownerIds) });
  });

  app.get('/api/premium/session', (req, res) => {
    const actorId = getActorId(req);
    const members = engine.listMembers();
    res.json({
      actorId,
      isBotOwner: engine.isBotOwner(actorId),
      ownerIds: Array.from(engine.ownerIds),
      members,
    });
  });

  // Public / Member Read Endpoints
  app.get('/api/premium/plans', (req, res) => {
    const includeInactive = req.query.includeInactive === '1' && engine.isBotOwner(getActorId(req));
    res.json({ plans: engine.listPlans(includeInactive) });
  });

  app.get('/api/premium/member/:userId', (req, res) => {
    try {
      const userId = Number(req.params.userId);
      if (!Number.isInteger(userId) || userId <= 0) {
        res.status(400).json({ error: 'Invalid Telegram user ID.' });
        return;
      }
      engine.ensureMemberRecord(userId);
      const card = engine.getMembershipCard(userId);
      const usageHistory = engine.getUserUsageHistory(userId, 20);
      const subHistory = engine.getUserSubscriptionHistory(userId, 20);
      const payments = engine.listPayments('ALL', 'ALL', '', userId);
      const notifications = engine.listUserPaymentNotifications(userId, 20);
      const settings = {
        manual_payment_methods: engine.getSetting('manual_payment_methods'),
        manual_payment_instructions: engine.getSetting('manual_payment_instructions'),
        billing_point: engine.getSetting('billing_point'),
        referral_required_count: engine.getSetting('referral_required_count'),
        referral_reward_days: engine.getSetting('referral_reward_days'),
        trial_enabled: engine.getSetting('trial_enabled'),
        trial_duration_days: engine.getSetting('trial_duration_days'),
        trial_plan_code: engine.getSetting('trial_plan_code'),
        payment_mode: engine.getSetting('payment_mode', 'BOTH'),
      };
      res.json({ card, usageHistory, subHistory, payments, notifications, settings });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/premium/member/:userId/quote/:planCode', (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const quote = engine.calculateUpgradeQuote(userId, req.params.planCode);
      res.json({ quote });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/premium/member/:userId/payment-options', (req, res) => {
    try {
      parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const planCode = req.query.planCode ? String(req.query.planCode) : undefined;
      const options = engine.getEnabledPaymentOptionsForMember(planCode);
      res.json({
        ...options,
        allowedCurrencies: engine.getSetting('allowed_currencies', 'USD,BDT,EUR'),
        minAmount: Number(engine.getSetting('payment_min_amount', '1')),
        maxAmount: Number(engine.getSetting('payment_max_amount', '5000')),
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/premium/member/:userId/payments', (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      res.json({ payments: engine.listPayments('ALL', 'ALL', '', userId) });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/member/:userId/payments', (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const { planCode, methodName, txReference, proofText, promoCode, giftRecipientId } = req.body ?? {};
      const payment = engine.createManualPayment({
        userId,
        planCode: String(planCode || ''),
        methodName: String(methodName || ''),
        txReference: String(txReference || ''),
        proofText: String(proofText || ''),
        promoCode: promoCode ? String(promoCode) : null,
        giftRecipientId: giftRecipientId ? Number(giftRecipientId) : null,
      });
      res.status(201).json({ payment });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/member/:userId/payments/automatic', async (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const { planCode, gatewayCode, promoCode, giftRecipientId } = req.body ?? {};
      const payment = await engine.initiateAutomaticPayment({
        userId,
        planCode: String(planCode || ''),
        gatewayCode: String(gatewayCode || ''),
        promoCode: promoCode ? String(promoCode) : null,
        giftRecipientId: giftRecipientId ? Number(giftRecipientId) : null,
      });
      res.status(201).json({ payment });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/member/:userId/payments/:paymentCode/verify', async (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const pay = engine.getPayment(req.params.paymentCode);
      if (!pay || Number(pay.user_id) !== userId) {
        res.status(404).json({ error: 'Payment not found for this user.' });
        return;
      }
      const { sessionId, valId } = req.body ?? {};
      const result = await engine.verifyAutomaticPaymentStatus(req.params.paymentCode, {
        sessionId: sessionId ? String(sessionId) : undefined,
        valId: valId ? String(valId) : undefined,
      });
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/member/:userId/payments/:paymentCode/refund-request', (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const { reason } = req.body ?? {};
      const result = engine.requestRefundByUser(userId, req.params.paymentCode, String(reason || ''));
      if (!result.ok) {
        res.status(400).json({ error: result.message });
        return;
      }
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/member/:userId/promo', (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const { code } = req.body ?? {};
      const result = engine.redeemPromoCode(userId, String(code || ''));
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/member/:userId/gift', (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const { giftCode } = req.body ?? {};
      const result = engine.redeemGift(userId, String(giftCode || ''));
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/member/:userId/trial', (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const result = engine.startFreeTrial(userId);
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/member/:userId/referral', (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const { refCode } = req.body ?? {};
      const result = engine.registerReferralLink(userId, String(refCode || ''));
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/member/:userId/simulate-otp', (req, res) => {
    try {
      const userId = parsePositiveIntParam(req.params.userId, 'Telegram user ID');
      const { country } = req.body ?? {};
      const billingPoint = engine.getSetting('billing_point', 'on_otp_verified');
      const opType = billingPoint === 'on_phone_submit' ? 'otp_phone_submit' : 'otp_verified';
      const result = engine.consumeQuotaAtomic(userId, opType, 1, {
        country: String(country || '+971'),
      });
      if (result.allowed && billingPoint === 'on_otp_verified') {
        engine.recordQualifyingReferralEvent(userId);
      }
      res.json({
        allowed: result.allowed,
        reason: result.message,
        used_today: result.usedToday,
        daily_limit: result.dailyLimit,
        remaining: result.remaining,
        plan_code: result.planName,
        timezone: engine.getSetting('timezone', 'Asia/Dhaka'),
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Strict Owner-Only Routes
  const requireOwner: express.RequestHandler = (req, res, next) => {
    const actorId = getActorId(req);
    if (!engine.isBotOwner(actorId)) {
      res.status(403).json({
        error: '🚫 Access denied. Only the Bot Owner can access Premium Management.',
        code: 'OWNER_ONLY',
      });
      return;
    }
    next();
  };

  app.get('/api/premium/owner/overview', requireOwner, (req, res) => {
    try {
      const days = req.query.days ? Number(req.query.days) : 30;
      const analytics = engine.getAnalytics(Number.isFinite(days) ? days : 30);
      const auditLogs = engine.listAuditLogs(25);
      const settings = engine.getAllSettings();
      const pendingPayments = engine.listPayments('PENDING');
      res.json({ analytics, auditLogs, settings, pendingPayments });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Owner Package Management
  app.get('/api/premium/owner/plans', requireOwner, (_req, res) => {
    res.json({ plans: engine.listPlans(true) });
  });

  app.post('/api/premium/owner/plans', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const body = req.body ?? {};
      const plan = engine.createPlan(actorId, {
        name: String(body.name || ''),
        price: Number(body.price),
        currency: String(body.currency || 'USD'),
        duration_days:
          body.duration_days === '' || body.duration_days === null || body.duration_days === undefined
            ? null
            : Number(body.duration_days),
        daily_limit: Number(body.daily_limit),
        priority: body.priority !== undefined ? Number(body.priority) : 25,
        description: String(body.description || ''),
        features: Array.isArray(body.features)
          ? body.features.map(String)
          : String(body.features || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
        max_devices: body.max_devices !== undefined ? Number(body.max_devices) : 1,
        support_level: String(body.support_level || 'Standard'),
      });
      res.status(201).json({ plan });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.patch('/api/premium/owner/plans/:id', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const planId = Number(req.params.id);
      const body = req.body ?? {};
      const updates: Record<string, unknown> = { ...body };
      if (typeof body.features === 'string') {
        updates.features = body.features
          .split(',')
          .map((s: string) => s.trim())
          .filter(Boolean);
      }
      const plan = engine.updatePlan(actorId, planId, updates);
      res.json({ plan });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/plans/:id/duplicate', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const plan = engine.duplicatePlan(actorId, Number(req.params.id));
      res.status(201).json({ plan });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.delete('/api/premium/owner/plans/:id', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const outcome = engine.deleteOrArchivePlan(actorId, Number(req.params.id));
      res.json({ outcome });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Owner Subscriptions & Members
  app.get('/api/premium/owner/subscriptions', requireOwner, (req, res) => {
    try {
      const status = String(req.query.status || 'ALL');
      const search = String(req.query.search || '');
      const subscriptions = engine.listSubscriptions(status, search);
      const members = engine.listMembers();
      res.json({ subscriptions, members });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/subscriptions/grant', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const { userId, planCode, durationDays } = req.body ?? {};
      const days =
        durationDays === '' || durationDays === null || durationDays === undefined
          ? undefined
          : Number(durationDays);
      const subscription = engine.grantOrSetSubscription(
        Number(userId),
        String(planCode || ''),
        days,
        'OWNER_MANUAL',
        actorId,
        'OWNER_GRANT',
      );
      res.json({ subscription });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/subscriptions/:userId/extend', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const { days, fromNow } = req.body ?? {};
      const subscription = engine.extendSubscription(
        Number(req.params.userId),
        Number(days),
        actorId,
        Boolean(fromNow),
      );
      res.json({ subscription });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/subscriptions/:userId/status', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const { status, note } = req.body ?? {};
      const subscription = engine.changeSubscriptionStatus(
        Number(req.params.userId),
        String(status) as SubscriptionStatus,
        actorId,
        String(note || ''),
      );
      res.json({ subscription });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/subscriptions/:userId/revoke', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const subscription = engine.revokeToFree(Number(req.params.userId), actorId);
      res.json({ subscription });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/subscriptions/:userId/reset-usage', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      engine.resetDailyUsage(Number(req.params.userId), actorId);
      res.json({ ok: true });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/premium/owner/subscriptions/:userId/history', requireOwner, (req, res) => {
    try {
      const userId = Number(req.params.userId);
      res.json({
        subHistory: engine.getUserSubscriptionHistory(userId, 30),
        usageHistory: engine.getUserUsageHistory(userId, 30),
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Owner Payments (12-Module Dual Payment Management)
  app.get('/api/premium/owner/payments/dashboard', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const status = String(req.query.status || 'ALL');
      const modeRaw = String(req.query.mode || 'ALL').toUpperCase();
      const mode: 'ALL' | PaymentMode =
        modeRaw === 'AUTOMATIC' || modeRaw === 'MANUAL' ? modeRaw : 'ALL';
      const search = String(req.query.search || '');
      const userIdFilter = req.query.userId ? Number(req.query.userId) : undefined;
      res.json({
        gateways: engine.listPaymentGateways(true, actorId),
        manualMethods: engine.listManualPaymentMethods(true, actorId),
        payments: engine.listPayments(status, mode, search, userIdFilter),
        paymentAnalytics: engine.getPaymentAnalytics(),
        notifications: engine.listOwnerPaymentNotifications(actorId, 40),
        settings: engine.getAllSettings(),
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/premium/owner/payments', requireOwner, (req, res) => {
    const status = String(req.query.status || 'ALL');
    const modeRaw = String(req.query.mode || 'ALL').toUpperCase();
    const mode: 'ALL' | PaymentMode =
      modeRaw === 'AUTOMATIC' || modeRaw === 'MANUAL' ? modeRaw : 'ALL';
    const search = String(req.query.search || '');
    const userIdFilter = req.query.userId ? Number(req.query.userId) : undefined;
    res.json({ payments: engine.listPayments(status, mode, search, userIdFilter) });
  });

  app.get('/api/premium/owner/payments/user/:userId', requireOwner, (req, res) => {
    try {
      const userId = Number(req.params.userId);
      res.json({ payments: engine.listPayments('ALL', 'ALL', '', userId) });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/payments/:paymentCode/approve', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const { note } = req.body ?? {};
      const result = engine.approvePayment(req.params.paymentCode, actorId, String(note || ''));
      if (!result.ok) {
        res.status(400).json({ error: result.message });
        return;
      }
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/payments/:paymentCode/reject', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const { status, note, revokeOnRefund } = req.body ?? {};
      const targetStatus = status === 'REFUNDED' ? 'REFUNDED' : 'REJECTED';
      const result = engine.rejectOrRefundPayment(
        req.params.paymentCode,
        actorId,
        targetStatus,
        String(note || ''),
        revokeOnRefund !== undefined ? Boolean(revokeOnRefund) : true,
      );
      if (!result.ok) {
        res.status(400).json({ error: result.message });
        return;
      }
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/payments/:paymentCode/request-info', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const { note } = req.body ?? {};
      const result = engine.requestPaymentMoreInfo(
        req.params.paymentCode,
        actorId,
        String(note || ''),
      );
      if (!result.ok) {
        res.status(400).json({ error: result.message });
        return;
      }
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.patch('/api/premium/owner/payments/:paymentCode/note', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const { internalNote } = req.body ?? {};
      const payment = engine.updatePaymentInternalNote(
        req.params.paymentCode,
        actorId,
        String(internalNote || ''),
      );
      res.json({ payment });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Owner Automatic API Gateways CRUD
  app.patch('/api/premium/owner/gateways/:gatewayCode', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const allowedPlans = Array.isArray(body.allowed_plan_codes)
        ? body.allowed_plan_codes.map(String)
        : typeof body.allowed_plan_codes === 'string'
          ? body.allowed_plan_codes
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
      const gateway = engine.updatePaymentGateway(actorId, req.params.gatewayCode, {
        ...body,
        ...(allowedPlans !== undefined ? { allowed_plan_codes: allowedPlans } : {}),
      });
      res.json({ gateway });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Owner Manual Payment Methods CRUD
  app.get('/api/premium/owner/manual-methods', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      res.json({ manualMethods: engine.listManualPaymentMethods(true, actorId) });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/manual-methods', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const allowedPlans = Array.isArray(body.allowed_plan_codes)
        ? body.allowed_plan_codes.map(String)
        : typeof body.allowed_plan_codes === 'string'
          ? body.allowed_plan_codes
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      const method = engine.createManualPaymentMethod(actorId, {
        name: String(body.name || ''),
        method_code: body.method_code ? String(body.method_code) : undefined,
        account_number: String(body.account_number || ''),
        account_type: body.account_type ? String(body.account_type) : undefined,
        instructions: body.instructions ? String(body.instructions) : undefined,
        reference_instructions: body.reference_instructions
          ? String(body.reference_instructions)
          : undefined,
        currency: body.currency ? String(body.currency) : undefined,
        min_amount: body.min_amount !== undefined ? Number(body.min_amount) : undefined,
        max_amount: body.max_amount !== undefined ? Number(body.max_amount) : undefined,
        require_proof: body.require_proof !== undefined ? Number(body.require_proof) : undefined,
        allowed_plan_codes: allowedPlans,
        is_enabled: body.is_enabled !== undefined ? Number(body.is_enabled) : 1,
      });
      res.status(201).json({ method });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.patch('/api/premium/owner/manual-methods/:id', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const allowedPlans = Array.isArray(body.allowed_plan_codes)
        ? body.allowed_plan_codes.map(String)
        : typeof body.allowed_plan_codes === 'string'
          ? body.allowed_plan_codes
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
      const method = engine.updateManualPaymentMethod(actorId, Number(req.params.id), {
        ...body,
        ...(allowedPlans !== undefined ? { allowed_plan_codes: allowedPlans } : {}),
      });
      res.json({ method });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.delete('/api/premium/owner/manual-methods/:id', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      engine.deleteManualPaymentMethod(actorId, Number(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Owner Growth: Promos, Gifts, Referrals
  app.get('/api/premium/owner/growth', requireOwner, (_req, res) => {
    res.json({
      promos: engine.listPromoCodes(),
      gifts: engine.listGifts(),
      referrals: engine.listReferrals(),
    });
  });

  app.post('/api/premium/owner/promos', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const { code, discountType, discountValue, applicablePlanCode, maxUses, perUserLimit, daysValid } = req.body ?? {};
      const promo = engine.createPromoCode(
        actorId,
        String(code || ''),
        String(discountType || 'PERCENT') as PromoDiscountType,
        Number(discountValue),
        applicablePlanCode ? String(applicablePlanCode) : null,
        Number(maxUses || 100),
        Number(perUserLimit || 1),
        daysValid === '' || daysValid === null || daysValid === undefined ? null : Number(daysValid),
      );
      res.status(201).json({ promo });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/promos/:code/toggle', requireOwner, (req, res) => {
    try {
      const promo = engine.togglePromoCode(getActorId(req), req.params.code);
      res.json({ promo });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/gifts', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const { recipientId, planCode, durationDays } = req.body ?? {};
      const gift = engine.grantFreeGift(actorId, Number(recipientId), String(planCode || ''), Number(durationDays || 30));
      res.status(201).json({ gift });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Owner Settings, Notifications, Audit Logs, Exports, Backups
  app.get('/api/premium/owner/system', requireOwner, (_req, res) => {
    res.json({
      settings: engine.getAllSettings(),
      notifications: engine.listNotifications(),
      auditLogs: engine.listAuditLogs(50),
    });
  });

  app.put('/api/premium/owner/settings', requireOwner, (req, res) => {
    try {
      const actorId = getActorId(req);
      const updates = (req.body ?? {}) as Record<string, string>;
      for (const [k, v] of Object.entries(updates)) {
        engine.setSetting(k, String(v), actorId);
      }
      res.json({ settings: engine.getAllSettings() });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/premium/owner/notifications/run', requireOwner, (req, res) => {
    try {
      const result = engine.runExpiryNotificationPass(getActorId(req));
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/premium/owner/export/csv', requireOwner, (req, res) => {
    try {
      const csv = engine.exportPaymentsCsv(getActorId(req));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="premium_payments_report.csv"');
      res.send(csv);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/premium/owner/backup', requireOwner, (req, res) => {
    try {
      const backup = engine.createBackup(getActorId(req));
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${backup.filename}"`);
      res.send(backup.bytes);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Integrated Python Bot Code Export
  app.get('/api/premium/owner/bot-integration', requireOwner, (_req, res) => {
    try {
      const files = buildIntegratedBotFiles(__dirname);
      const checkpoints = getIntegrationCheckpoints();
      res.json({
        checkpoints,
        files: {
          'bot_integrated.py': files.botIntegratedPy,
          'premium_system.py': files.premiumSystemPy,
          'pg_vault_sync.py': files.pgVaultSyncPy,
          'requirements.txt': files.requirementsTxt,
        },
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // PostgreSQL Project Vault & Cloud Backup (Owner-Only, reads DATABASE_URL or one-time POST DSN without echoing credentials)
  app.get('/api/premium/owner/pg-vault/status', requireOwner, async (_req, res) => {
    const envConfigured = Boolean((process.env.DATABASE_URL || '').trim());
    if (!envConfigured) {
      res.json({ configured: false, hostLabel: null, databaseName: null, snapshots: [], dbBackups: [] });
      return;
    }
    try {
      const listing = await listPostgresSnapshots();
      res.json({ configured: true, ...listing });
    } catch (err) {
      const { hostLabel, databaseName } = (() => {
        try {
          return resolveSafePostgresDsn();
        } catch {
          return { hostLabel: null, databaseName: null };
        }
      })();
      res.status(502).json({
        configured: true,
        hostLabel,
        databaseName,
        snapshots: [],
        dbBackups: [],
        error: err instanceof Error ? err.message : 'PostgreSQL connection failed',
      });
    }
  });

  app.post('/api/premium/owner/pg-vault/snapshots', requireOwner, async (req, res) => {
    try {
      const body = (req.body ?? {}) as { connectionString?: string };
      const listing = await listPostgresSnapshots(body.connectionString);
      res.json({ configured: true, ...listing });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to PostgreSQL.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/premium/owner/pg-vault/sync', requireOwner, async (req, res) => {
    try {
      const actorId = getActorId(req);
      const body = (req.body ?? {}) as {
        connectionString?: string;
        label?: string;
        includeDbBackup?: boolean;
      };
      const includeDb = body.includeDbBackup !== false;
      const dbBackup = includeDb ? engine.createBackup(actorId) : null;
      const analytics = engine.getAnalytics(30);
      const synced = await saveProjectSnapshotToPostgres(__dirname, {
        connectionString: body.connectionString,
        label: body.label || 'Manual Owner Project Vault Sync',
        actorId,
        dbBackup: dbBackup
          ? {
              filename: dbBackup.filename,
              bytes: dbBackup.bytes,
              summary: {
                active_subscriptions: analytics.active_subscriptions,
                total_registered_users: analytics.total_registered_users,
                net_revenue: analytics.net_revenue,
              },
            }
          : null,
      });
      res.status(201).json(synced);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to sync project files to PostgreSQL.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/premium/owner/pg-vault/snapshots/:snapshotId/files', requireOwner, async (req, res) => {
    try {
      const snapshotId = parsePositiveIntParam(req.params.snapshotId, 'snapshot ID');
      const body = (req.body ?? {}) as { connectionString?: string };
      const files = await listSnapshotFilesFromPostgres(snapshotId, body.connectionString);
      res.json({ files });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load snapshot files.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/premium/owner/pg-vault/snapshots/:snapshotId/download', requireOwner, async (req, res) => {
    try {
      const snapshotId = parsePositiveIntParam(req.params.snapshotId, 'snapshot ID');
      const body = (req.body ?? {}) as { connectionString?: string; filePath?: string };
      const exported = await exportSnapshotFromPostgres(
        snapshotId,
        body.connectionString,
        body.filePath ? String(body.filePath) : undefined,
      );
      res.json(exported);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to export snapshot from PostgreSQL.';
      res.status(400).json({ error: msg });
    }
  });

  // Unknown API endpoints return JSON 404 rather than SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Vite / Static Serving
  const distDir = path.join(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
