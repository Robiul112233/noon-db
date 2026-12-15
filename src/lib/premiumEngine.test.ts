import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  OwnerOnlyError,
  PremiumEngine,
  ValidationError,
  calculateProrationCredit,
  evaluatePromoBenefit,
} from './premiumEngine';
import { verifyStripeWebhookSignature } from './paymentGateways';

const OWNER_ID = 6864515052;
const SUB_ADMIN_ID = 77001;

test('strict owner-only authorization blocks sub-admins and members', () => {
  const engine = new PremiumEngine(':memory:', [OWNER_ID]);
  assert.equal(engine.isBotOwner(OWNER_ID), true);
  assert.equal(engine.isBotOwner(SUB_ADMIN_ID), false);

  assert.throws(
    () =>
      engine.createPlan(SUB_ADMIN_ID, {
        name: 'Rogue',
        price: 10,
        daily_limit: 50,
      }),
    OwnerOnlyError,
  );

  assert.throws(() => engine.setSetting('timezone', 'UTC', SUB_ADMIN_ID), OwnerOnlyError);
  assert.throws(() => engine.grantFreeGift(SUB_ADMIN_ID, 1004, 'GOLD', 7), OwnerOnlyError);
  engine.close();
});

test('package CRUD, duplicate, and archive-when-referenced behavior', () => {
  const engine = new PremiumEngine(':memory:', [OWNER_ID]);
  const plat = engine.createPlan(OWNER_ID, {
    name: 'PLATINUM',
    price: 40,
    currency: 'USD',
    duration_days: 30,
    daily_limit: 500,
    priority: 50,
    features: ['500 ops/day', 'Dedicated queue'],
  });
  assert.equal(plat.plan_code, 'PLATINUM');
  assert.equal(plat.daily_limit, 500);

  const dup = engine.duplicatePlan(OWNER_ID, plat.id);
  assert.equal(dup.daily_limit, 500);
  // Unused plan is deleted
  assert.equal(engine.deleteOrArchivePlan(OWNER_ID, dup.id), 'DELETED');

  // Grant PLATINUM to a user so it becomes referenced, then deleting archives it
  engine.grantOrSetSubscription(2001, 'PLATINUM', 30, 'TEST', OWNER_ID);
  assert.equal(engine.deleteOrArchivePlan(OWNER_ID, plat.id), 'ARCHIVED');
  const archived = engine.getPlan(plat.id);
  assert.equal(archived?.status, 'ARCHIVED');
  engine.close();
});

test('atomic daily quota enforcement blocks once limit is reached and restores on reset', () => {
  const engine = new PremiumEngine(':memory:', [OWNER_ID]);
  const userId = 3001; // Default FREE tier has 2 ops/day

  const r1 = engine.consumeQuotaAtomic(userId, 'otp_operation', 1);
  assert.equal(r1.allowed, true);
  assert.equal(r1.usedToday, 1);
  assert.equal(r1.remaining, 1);

  const r2 = engine.consumeQuotaAtomic(userId, 'otp_operation', 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.usedToday, 2);
  assert.equal(r2.remaining, 0);

  const r3 = engine.consumeQuotaAtomic(userId, 'otp_operation', 1);
  assert.equal(r3.allowed, false);
  assert.match(r3.message, /DAILY LIMIT REACHED/);

  engine.resetDailyUsage(userId, OWNER_ID);
  const r4 = engine.consumeQuotaAtomic(userId, 'otp_operation', 1);
  assert.equal(r4.allowed, true);
  assert.equal(r4.usedToday, 1);
  engine.close();
});

test('proration credit and promo discount math', () => {
  const now = new Date('2026-12-14T00:00:00.000Z');
  const halfLeft = new Date(now.getTime() + 15 * 86_400_000).toISOString();
  const proration = calculateProrationCredit(12, 30, halfLeft, now, true);
  assert.equal(proration.remainingDays, 15);
  assert.equal(proration.credit, 6);

  const pct = evaluatePromoBenefit(20, 'PERCENT', 25);
  assert.equal(pct.discountAmount, 5);

  const fixed = evaluatePromoBenefit(10, 'FIXED', 15);
  assert.equal(fixed.discountAmount, 10);
});

test('manual payment approval grants subscription, blocks duplicate approval, and updates analytics', () => {
  const engine = new PremiumEngine(':memory:', [OWNER_ID]);
  engine.createPromoCode(OWNER_ID, 'SAVE20', 'PERCENT', 20, 'GOLD', 5, 1, 30);

  const payment = engine.createManualPayment({
    userId: 4001,
    planCode: 'GOLD',
    methodName: 'bKash',
    txReference: 'BK-112233',
    proofText: 'Sent 9.60 USD',
    promoCode: 'SAVE20',
  });
  assert.equal(payment.amount_gross, 12);
  assert.equal(payment.discount_amount, 2.4);
  assert.equal(payment.amount_net, 9.6);
  assert.equal(payment.status, 'PENDING');

  const first = engine.approvePayment(payment.payment_code, OWNER_ID, 'Verified');
  assert.equal(first.ok, true);

  // Duplicate approval must be blocked
  const second = engine.approvePayment(payment.payment_code, OWNER_ID, 'Retry');
  assert.equal(second.ok, false);
  assert.match(second.message, /Duplicate approval blocked/);

  const sub = engine.getActiveSubscription(4001);
  assert.equal(sub?.snapshot.plan_code, 'GOLD');
  assert.equal(sub?.snapshot.daily_limit, 100);

  const stats = engine.getAnalytics(30);
  assert.equal(stats.successful_payments, 1);
  assert.equal(stats.net_revenue, 9.6);
  engine.close();
});

test('free trial one-time check, gift recipient binding, and referral milestone reward', () => {
  const engine = new PremiumEngine(':memory:', [OWNER_ID]);

  // Free trial works once
  assert.equal(engine.startFreeTrial(5001).ok, true);
  assert.equal(engine.startFreeTrial(5001).ok, false);

  // Gift bound to recipient
  const gift = engine.grantFreeGift(OWNER_ID, 5002, 'GOLD', 10);
  assert.equal(engine.redeemGift(5001, gift.gift_code).ok, false);
  assert.equal(engine.redeemGift(5002, gift.gift_code).ok, true);
  assert.equal(engine.getActiveSubscription(5002)?.snapshot.plan_code, 'GOLD');

  // Referrals: 5 qualified -> 3 days reward, self-referral blocked
  engine.setSetting('referral_required_count', '2', OWNER_ID);
  engine.setSetting('referral_reward_days', '4', OWNER_ID);
  const refCode = engine.getOrCreateReferralCode(6000);
  assert.equal(engine.registerReferralLink(6000, refCode).ok, false);
  assert.equal(engine.registerReferralLink(6001, refCode).ok, true);
  assert.equal(engine.registerReferralLink(6002, refCode).ok, true);

  assert.equal(engine.recordQualifyingReferralEvent(6001), false);
  assert.equal(engine.recordQualifyingReferralEvent(6002), true);
  assert.equal(engine.getActiveSubscription(6000)?.snapshot.plan_code, 'BRONZE');
  engine.close();
});

test('seedDemoWorkspace populates members, payments, promos, gifts, and analytics cleanly', () => {
  const engine = new PremiumEngine(':memory:', [OWNER_ID]);
  engine.seedDemoWorkspace();
  assert.equal(engine.listMembers().length, 6);
  assert.equal(engine.listPayments('PENDING').length, 1);
  assert.equal(engine.listPromoCodes().length, 2);
  assert.equal(engine.listGifts().length, 1);
  const stats = engine.getAnalytics(30);
  assert.equal(stats.net_revenue, 37);
  assert.equal(stats.pending_payments, 1);
  engine.close();
});

test('owner manual payment method CRUD, scoping, and duplicate TX protection', () => {
  const engine = new PremiumEngine(':memory:', [OWNER_ID]);

  // Sub-admin blocked from creating manual methods or toggling gateways
  assert.throws(
    () =>
      engine.createManualPaymentMethod(SUB_ADMIN_ID, {
        name: 'Rogue Method',
        account_number: '12345',
      }),
    OwnerOnlyError,
  );
  assert.throws(
    () => engine.updatePaymentGateway(SUB_ADMIN_ID, 'STRIPE', { is_enabled: 1 }),
    OwnerOnlyError,
  );

  // Create Rocket method scoped to GOLD only
  const rocket = engine.createManualPaymentMethod(OWNER_ID, {
    name: 'Rocket Agent',
    account_number: '01811223344',
    account_type: 'Agent',
    instructions: 'Cash out to agent number',
    currency: 'USD',
    allowed_plan_codes: ['GOLD'],
    is_enabled: 1,
  });

  const optsBronze = engine.getEnabledPaymentOptionsForMember('BRONZE');
  assert.equal(optsBronze.manualMethods.some((m) => m.method_code === rocket.method_code), false);

  const optsGold = engine.getEnabledPaymentOptionsForMember('GOLD');
  assert.equal(optsGold.manualMethods.some((m) => m.method_code === rocket.method_code), true);

  // Submit manual payment using Rocket
  const p1 = engine.createManualPayment({
    userId: 7001,
    planCode: 'GOLD',
    methodName: rocket.method_code,
    txReference: 'RCK-778899',
    proofText: 'Sender 01899887766',
  });
  assert.equal(p1.payment_mode, 'MANUAL');
  assert.equal(p1.status, 'PENDING');

  // Duplicate TX reference must be rejected + owner alert emitted
  assert.throws(
    () =>
      engine.createManualPayment({
        userId: 7002,
        planCode: 'GOLD',
        methodName: rocket.method_code,
        txReference: 'RCK-778899',
        proofText: 'Duplicate attempt',
      }),
    ValidationError,
  );
  const alerts = engine.listOwnerPaymentNotifications(OWNER_ID, 20);
  assert.equal(alerts.some((a) => a.event_type === 'DUPLICATE_TX_ATTEMPT'), true);

  // Disable method blocks further submissions
  engine.updateManualPaymentMethod(OWNER_ID, rocket.id, { is_enabled: 0 });
  assert.throws(
    () =>
      engine.createManualPayment({
        userId: 7003,
        planCode: 'GOLD',
        methodName: rocket.method_code,
        txReference: 'RCK-111222',
        proofText: 'After disable',
      }),
    ValidationError,
  );

  engine.deleteManualPaymentMethod(OWNER_ID, rocket.id);
  engine.close();
});

test('Stripe webhook HMAC verification, automatic settlement idempotency, amount tamper guard, and refund lifecycle', () => {
  const engine = new PremiumEngine(':memory:', [OWNER_ID]);

  // 1. Verify HMAC signature helper
  const secret = 'whsec_test_secret_12345';
  const payload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');

  assert.equal(verifyStripeWebhookSignature(payload, `t=${ts},v1=${sig}`, secret).valid, true);
  assert.equal(verifyStripeWebhookSignature(payload, `t=${ts},v1=deadbeef`, secret).valid, false);

  // 2. Seed an automatic processing order in SQLite and verify idempotent completion + tamper rejection
  const gold = engine.getPlan(undefined, 'GOLD')!;
  engine.ensureMemberRecord(8001, 'AutoBuyer', 'autobuyer');
  engine['db']
    .prepare(
      `INSERT INTO premium_payments (
        payment_code, user_id, plan_id, purpose, payment_mode, method_type, gateway_code,
        amount_gross, discount_amount, amount_net, currency, status, verification_status,
        owner_review_status, refund_status, created_at, updated_at
      ) VALUES ('PAY-AUTO1', 8001, ?, 'SUBSCRIBE', 'AUTOMATIC', 'AUTOMATIC', 'STRIPE', 12, 0, 12, 'USD', 'PROCESSING', 'UNVERIFIED', 'N/A', 'NONE', ?, ?)`,
    )
    .run(gold.id, new Date().toISOString(), new Date().toISOString());

  // Tampered amount must be blocked & flagged as SUSPICIOUS_ACTIVITY
  const tampered = engine.completeVerifiedAutomaticPayment({
    paymentCode: 'PAY-AUTO1',
    externalTxId: 'pi_tamper',
    verifiedAmount: 1.0,
    verifiedCurrency: 'USD',
    gatewayCode: 'STRIPE',
  });
  assert.equal(tampered.ok, false);
  assert.equal(engine.getPayment('PAY-AUTO1')?.status, 'FAILED');
  assert.equal(
    engine.listOwnerPaymentNotifications(OWNER_ID, 10).some((n) => n.event_type === 'SUSPICIOUS_ACTIVITY'),
    true,
  );

  // Valid automatic payment settles & activates subscription once (idempotent on replay)
  engine['db']
    .prepare(
      `INSERT INTO premium_payments (
        payment_code, user_id, plan_id, purpose, payment_mode, method_type, gateway_code,
        amount_gross, discount_amount, amount_net, currency, status, verification_status,
        owner_review_status, refund_status, created_at, updated_at
      ) VALUES ('PAY-AUTO2', 8001, ?, 'SUBSCRIBE', 'AUTOMATIC', 'AUTOMATIC', 'STRIPE', 12, 0, 12, 'USD', 'PROCESSING', 'UNVERIFIED', 'N/A', 'NONE', ?, ?)`,
    )
    .run(gold.id, new Date().toISOString(), new Date().toISOString());

  const ok1 = engine.completeVerifiedAutomaticPayment({
    paymentCode: 'PAY-AUTO2',
    externalTxId: 'pi_real_123',
    verifiedAmount: 12,
    verifiedCurrency: 'USD',
    gatewayCode: 'STRIPE',
  });
  assert.equal(ok1.ok, true);
  assert.equal(engine.getActiveSubscription(8001)?.snapshot.plan_code, 'GOLD');

  const okReplay = engine.completeVerifiedAutomaticPayment({
    paymentCode: 'PAY-AUTO2',
    externalTxId: 'pi_real_123',
    verifiedAmount: 12,
    verifiedCurrency: 'USD',
    gatewayCode: 'STRIPE',
  });
  assert.equal(okReplay.alreadyProcessed, true);

  // User refund request -> Owner refund -> subscription revoked to FREE & separate analytics updated
  const reqRef = engine.requestRefundByUser(8001, 'PAY-AUTO2', 'Changed mind');
  assert.equal(reqRef.ok, true);
  assert.equal(engine.getPayment('PAY-AUTO2')?.refund_status, 'REQUESTED');

  const refunded = engine.rejectOrRefundPayment('PAY-AUTO2', OWNER_ID, 'REFUNDED', 'Approved refund', true);
  assert.equal(refunded.ok, true);
  assert.equal(engine.getPayment('PAY-AUTO2')?.status, 'REFUNDED');
  assert.equal(engine.getActiveSubscription(8001)?.snapshot.plan_code, 'FREE');

  const payReport = engine.getPaymentAnalytics();
  assert.equal(payReport.refunded_count, 1);
  assert.equal(payReport.refunded_amount, 12);
  engine.close();
});

