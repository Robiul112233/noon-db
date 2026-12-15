import crypto from 'node:crypto';
import type { PaymentGatewayConfig } from '../types/premium.ts';

export interface GatewayCredentialSpec {
  providerType: string;
  requiredEnvVars: string[];
  supportsRealApi: boolean;
  defaultTestBaseUrl: string;
  defaultLiveBaseUrl: string;
  setupDocs: string;
}

export const GATEWAY_SPECS: Record<string, GatewayCredentialSpec> = {
  STRIPE: {
    providerType: 'STRIPE',
    requiredEnvVars: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
    supportsRealApi: true,
    defaultTestBaseUrl: 'https://api.stripe.com',
    defaultLiveBaseUrl: 'https://api.stripe.com',
    setupDocs:
      'Set STRIPE_SECRET_KEY (sk_test_... or sk_live_...) and STRIPE_WEBHOOK_SECRET (whsec_...) in server secrets. Configure webhook endpoint to /api/payments/webhook/STRIPE.',
  },
  SSLCOMMERZ: {
    providerType: 'SSLCOMMERZ',
    requiredEnvVars: ['SSLCOMMERZ_STORE_ID', 'SSLCOMMERZ_STORE_PASSWORD'],
    supportsRealApi: true,
    defaultTestBaseUrl: 'https://sandbox.sslcommerz.com',
    defaultLiveBaseUrl: 'https://securepay.sslcommerz.com',
    setupDocs:
      'Set SSLCOMMERZ_STORE_ID and SSLCOMMERZ_STORE_PASSWORD in server secrets. Server verifies IPN callbacks via SSLCommerz validationserverAPI.php.',
  },
  PAYPAL: {
    providerType: 'PAYPAL',
    requiredEnvVars: ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET'],
    supportsRealApi: true,
    defaultTestBaseUrl: 'https://api-m.sandbox.paypal.com',
    defaultLiveBaseUrl: 'https://api-m.paypal.com',
    setupDocs:
      'Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET in server secrets for PayPal Orders v2 checkout & server-side order verification.',
  },
  BKASH_API: {
    providerType: 'BKASH_API',
    requiredEnvVars: ['BKASH_APP_KEY', 'BKASH_APP_SECRET', 'BKASH_USERNAME', 'BKASH_PASSWORD'],
    supportsRealApi: true,
    defaultTestBaseUrl: 'https://tokenized.sandbox.bka.sh/v1.2.0-beta',
    defaultLiveBaseUrl: 'https://tokenized.pay.bka.sh/v1.2.0-beta',
    setupDocs:
      'Set BKASH_APP_KEY, BKASH_APP_SECRET, BKASH_USERNAME, and BKASH_PASSWORD from your approved bKash Merchant Portal.',
  },
  NAGAD_API: {
    providerType: 'NAGAD_API',
    requiredEnvVars: ['NAGAD_MERCHANT_ID', 'NAGAD_PUBLIC_KEY', 'NAGAD_PRIVATE_KEY'],
    supportsRealApi: false,
    defaultTestBaseUrl: 'https://sandbox.mynagad.com:10080/remote-payment-gateway-1.0/api/dfs',
    defaultLiveBaseUrl: 'https://api.mynagad.com/api/dfs',
    setupDocs:
      'Set NAGAD_MERCHANT_ID, NAGAD_PUBLIC_KEY, and NAGAD_PRIVATE_KEY. Requires official Nagad Merchant RSA signing integration.',
  },
};

const ALLOWED_GATEWAY_HOST_SUFFIXES = [
  'api.stripe.com',
  'sandbox.sslcommerz.com',
  'securepay.sslcommerz.com',
  'api-m.sandbox.paypal.com',
  'api-m.paypal.com',
  'tokenized.sandbox.bka.sh',
  'tokenized.pay.bka.sh',
  'sandbox.mynagad.com',
  'api.mynagad.com',
];

export function validateSafeGatewayUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid gateway base URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Gateway API URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  const allowed = ALLOWED_GATEWAY_HOST_SUFFIXES.some((suffix) => host === suffix);
  if (!allowed) {
    throw new Error(`Unsupported or untrusted gateway host: ${host}`);
  }
  return parsed;
}

export function inspectGatewayCredentials(gatewayCode: string): {
  requiredEnvVars: string[];
  missingEnvVars: string[];
  configured: boolean;
} {
  const spec = GATEWAY_SPECS[gatewayCode.toUpperCase()];
  if (!spec) {
    return { requiredEnvVars: [], missingEnvVars: [], configured: false };
  }
  const missing = spec.requiredEnvVars.filter((envKey) => !(process.env[envKey] || '').trim());
  return {
    requiredEnvVars: spec.requiredEnvVars,
    missingEnvVars: missing,
    configured: missing.length === 0,
  };
}

export function verifyStripeWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string,
  webhookSecret: string,
  toleranceSeconds = 300,
): { valid: boolean; reason?: string } {
  if (!signatureHeader || !webhookSecret) {
    return { valid: false, reason: 'Missing Stripe-Signature header or STRIPE_WEBHOOK_SECRET.' };
  }
  const parts = signatureHeader.split(',').map((part) => part.trim());
  const timestampPart = parts.find((p) => p.startsWith('t='));
  const signatures = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!timestampPart || signatures.length === 0) {
    return { valid: false, reason: 'Malformed Stripe-Signature header.' };
  }

  const timestamp = Number(timestampPart.slice(2));
  if (!Number.isFinite(timestamp)) {
    return { valid: false, reason: 'Invalid Stripe-Signature timestamp.' };
  }

  const age = Math.abs(Math.floor(Date.now() / 1000) - timestamp);
  if (age > toleranceSeconds) {
    return { valid: false, reason: 'Stripe webhook timestamp outside tolerance window.' };
  }

  const payload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf-8') : rawBody;
  const signedPayload = `${timestamp}.${payload}`;
  const expectedSig = crypto
    .createHmac('sha256', webhookSecret)
    .update(signedPayload, 'utf8')
    .digest('hex');

  const expectedBuf = Buffer.from(expectedSig, 'hex');
  const matched = signatures.some((sig) => {
    try {
      const candidateBuf = Buffer.from(sig, 'hex');
      return candidateBuf.length === expectedBuf.length && crypto.timingSafeEqual(candidateBuf, expectedBuf);
    } catch {
      return false;
    }
  });

  return matched ? { valid: true } : { valid: false, reason: 'Stripe webhook HMAC signature mismatch.' };
}

export interface GatewaySessionResult {
  checkoutUrl: string;
  externalSessionId: string;
  externalStatus: string;
}

export interface GatewayVerificationResult {
  verifiedPaid: boolean;
  status: 'PAID' | 'PENDING' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
  externalTxId: string;
  amount: number;
  currency: string;
  rawSummary: Record<string, unknown>;
}

export async function initiateGatewayCheckoutSession(
  gateway: PaymentGatewayConfig,
  params: {
    paymentCode: string;
    userId: number;
    planCode: string;
    planName: string;
    amount: number;
    currency: string;
    successUrl: string;
    cancelUrl: string;
  },
): Promise<GatewaySessionResult> {
  const creds = inspectGatewayCredentials(gateway.gateway_code);
  if (!creds.configured) {
    throw new Error(
      `${gateway.display_name} cannot initiate live/test API checkout because required server environment variables are not configured: ${creds.missingEnvVars.join(', ')}.`,
    );
  }

  const baseUrl = validateSafeGatewayUrl(
    gateway.api_base_url ||
      (gateway.mode === 'LIVE'
        ? GATEWAY_SPECS[gateway.gateway_code]?.defaultLiveBaseUrl
        : GATEWAY_SPECS[gateway.gateway_code]?.defaultTestBaseUrl) ||
      '',
  );

  if (gateway.provider_type === 'STRIPE') {
    const secretKey = process.env.STRIPE_SECRET_KEY!.trim();
    const unitAmount = Math.round(params.amount * 100);
    const body = new URLSearchParams({
      mode: 'payment',
      client_reference_id: params.paymentCode,
      success_url: `${params.successUrl}?payment_code=${encodeURIComponent(params.paymentCode)}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${params.cancelUrl}?payment_code=${encodeURIComponent(params.paymentCode)}`,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': params.currency.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(unitAmount),
      'line_items[0][price_data][product_data][name]': `Telegram Bot ${params.planName} (${params.planCode})`,
      'metadata[payment_code]': params.paymentCode,
      'metadata[user_id]': String(params.userId),
      'metadata[plan_code]': params.planCode,
    });

    const resp = await fetch(`${baseUrl.origin}/v1/checkout/sessions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': params.paymentCode,
      },
      body: body.toString(),
    });
    const json = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok || !json.url || !json.id) {
      const errMsg =
        (json.error as { message?: string } | undefined)?.message ||
        `Stripe checkout session creation failed (${resp.status}).`;
      throw new Error(errMsg);
    }
    return {
      checkoutUrl: String(json.url),
      externalSessionId: String(json.id),
      externalStatus: String(json.status || 'open'),
    };
  }

  if (gateway.provider_type === 'SSLCOMMERZ') {
    const storeId = process.env.SSLCOMMERZ_STORE_ID!.trim();
    const storePasswd = process.env.SSLCOMMERZ_STORE_PASSWORD!.trim();
    const form = new URLSearchParams({
      store_id: storeId,
      store_passwd: storePasswd,
      total_amount: params.amount.toFixed(2),
      currency: params.currency.toUpperCase(),
      tran_id: params.paymentCode,
      success_url: `${params.successUrl}?payment_code=${encodeURIComponent(params.paymentCode)}`,
      fail_url: `${params.cancelUrl}?payment_code=${encodeURIComponent(params.paymentCode)}&failed=1`,
      cancel_url: `${params.cancelUrl}?payment_code=${encodeURIComponent(params.paymentCode)}`,
      ipn_url: gateway.webhook_url || `${params.successUrl.replace(/\/[^/]*$/, '')}/api/payments/webhook/SSLCOMMERZ`,
      product_name: `Telegram Bot ${params.planName}`,
      product_category: 'Subscription',
      product_profile: 'non-physical-goods',
      cus_name: `Telegram User ${params.userId}`,
      cus_email: `tg${params.userId}@telegram.local`,
      cus_add1: 'Telegram',
      cus_city: 'Dhaka',
      cus_country: 'Bangladesh',
      cus_phone: '01700000000',
      shipping_method: 'NO',
    });

    const resp = await fetch(`${baseUrl.origin}/gwprocess/v4/api.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const json = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok || json.status !== 'SUCCESS' || !json.GatewayPageURL) {
      throw new Error(String(json.failedreason || 'SSLCommerz session initiation failed.'));
    }
    return {
      checkoutUrl: String(json.GatewayPageURL),
      externalSessionId: String(json.sessionkey || params.paymentCode),
      externalStatus: String(json.status),
    };
  }

  if (gateway.provider_type === 'PAYPAL') {
    const clientId = process.env.PAYPAL_CLIENT_ID!.trim();
    const clientSecret = process.env.PAYPAL_CLIENT_SECRET!.trim();
    const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

    const tokenResp = await fetch(`${baseUrl.origin}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    const tokenJson = (await tokenResp.json()) as { access_token?: string; error_description?: string };
    if (!tokenResp.ok || !tokenJson.access_token) {
      throw new Error(tokenJson.error_description || 'PayPal OAuth token request failed.');
    }

    const orderResp = await fetch(`${baseUrl.origin}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        'Content-Type': 'application/json',
        'PayPal-Request-Id': params.paymentCode,
      },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          {
            reference_id: params.paymentCode,
            custom_id: `${params.userId}:${params.planCode}`,
            amount: {
              currency_code: params.currency.toUpperCase(),
              value: params.amount.toFixed(2),
            },
          },
        ],
        application_context: {
          return_url: `${params.successUrl}?payment_code=${encodeURIComponent(params.paymentCode)}`,
          cancel_url: `${params.cancelUrl}?payment_code=${encodeURIComponent(params.paymentCode)}`,
        },
      }),
    });
    const orderJson = (await orderResp.json()) as {
      id?: string;
      status?: string;
      links?: Array<{ rel: string; href: string }>;
      message?: string;
    };
    const approveLink = orderJson.links?.find((l) => l.rel === 'approve')?.href;
    if (!orderResp.ok || !orderJson.id || !approveLink) {
      throw new Error(orderJson.message || 'PayPal order creation failed.');
    }
    return {
      checkoutUrl: approveLink,
      externalSessionId: orderJson.id,
      externalStatus: orderJson.status || 'CREATED',
    };
  }

  throw new Error(
    `Direct session initiation for ${gateway.display_name} requires official merchant API implementation with active merchant credentials.`,
  );
}

export async function verifyGatewayTransactionServerSide(
  gateway: PaymentGatewayConfig,
  params: {
    paymentCode: string;
    externalSessionId?: string | null;
    valId?: string | null;
  },
): Promise<GatewayVerificationResult> {
  const creds = inspectGatewayCredentials(gateway.gateway_code);
  if (!creds.configured) {
    throw new Error(
      `${gateway.display_name} verification unavailable: missing ${creds.missingEnvVars.join(', ')}.`,
    );
  }

  const baseUrl = validateSafeGatewayUrl(
    gateway.api_base_url ||
      (gateway.mode === 'LIVE'
        ? GATEWAY_SPECS[gateway.gateway_code]?.defaultLiveBaseUrl
        : GATEWAY_SPECS[gateway.gateway_code]?.defaultTestBaseUrl) ||
      '',
  );

  if (gateway.provider_type === 'STRIPE') {
    if (!params.externalSessionId) {
      throw new Error('Missing Stripe Checkout Session ID.');
    }
    const secretKey = process.env.STRIPE_SECRET_KEY!.trim();
    const resp = await fetch(
      `${baseUrl.origin}/v1/checkout/sessions/${encodeURIComponent(params.externalSessionId)}`,
      {
        headers: { Authorization: `Bearer ${secretKey}` },
      },
    );
    const json = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok) {
      throw new Error(
        (json.error as { message?: string } | undefined)?.message ||
          'Stripe verification lookup failed.',
      );
    }
    const payStatus = String(json.payment_status || '');
    const sessionStatus = String(json.status || '');
    const amountTotal = Number(json.amount_total || 0) / 100;
    const currency = String(json.currency || '').toUpperCase();
    const txId = String(json.payment_intent || json.id || params.externalSessionId);

    if (payStatus === 'paid' && sessionStatus === 'complete') {
      return {
        verifiedPaid: true,
        status: 'PAID',
        externalTxId: txId,
        amount: amountTotal,
        currency,
        rawSummary: { id: json.id, payment_status: payStatus, status: sessionStatus },
      };
    }
    return {
      verifiedPaid: false,
      status: sessionStatus === 'expired' ? 'EXPIRED' : 'PENDING',
      externalTxId: txId,
      amount: amountTotal,
      currency,
      rawSummary: { id: json.id, payment_status: payStatus, status: sessionStatus },
    };
  }

  if (gateway.provider_type === 'SSLCOMMERZ') {
    if (!params.valId) {
      throw new Error('Missing SSLCommerz val_id for server-side verification.');
    }
    const storeId = process.env.SSLCOMMERZ_STORE_ID!.trim();
    const storePasswd = process.env.SSLCOMMERZ_STORE_PASSWORD!.trim();
    const qs = new URLSearchParams({
      val_id: params.valId,
      store_id: storeId,
      store_passwd: storePasswd,
      format: 'json',
    });
    const resp = await fetch(`${baseUrl.origin}/validator/api/validationserverAPI.php?${qs.toString()}`);
    const json = (await resp.json()) as Record<string, unknown>;
    const st = String(json.status || '');
    const amount = Number(json.amount || 0);
    const currency = String(json.currency || '').toUpperCase();
    const txId = String(json.bank_tran_id || json.val_id || params.valId);

    if (st === 'VALID' || st === 'VALIDATED') {
      return {
        verifiedPaid: true,
        status: 'PAID',
        externalTxId: txId,
        amount,
        currency,
        rawSummary: { tran_id: json.tran_id, status: st, val_id: json.val_id },
      };
    }
    return {
      verifiedPaid: false,
      status: st === 'FAILED' ? 'FAILED' : 'CANCELLED',
      externalTxId: txId,
      amount,
      currency,
      rawSummary: { tran_id: json.tran_id, status: st },
    };
  }

  if (gateway.provider_type === 'PAYPAL') {
    if (!params.externalSessionId) {
      throw new Error('Missing PayPal Order ID.');
    }
    const clientId = process.env.PAYPAL_CLIENT_ID!.trim();
    const clientSecret = process.env.PAYPAL_CLIENT_SECRET!.trim();
    const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

    const tokenResp = await fetch(`${baseUrl.origin}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    const tokenJson = (await tokenResp.json()) as { access_token?: string };
    if (!tokenResp.ok || !tokenJson.access_token) {
      throw new Error('PayPal token verification failed.');
    }

    const orderResp = await fetch(
      `${baseUrl.origin}/v2/checkout/orders/${encodeURIComponent(params.externalSessionId)}`,
      {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      },
    );
    const orderJson = (await orderResp.json()) as {
      id?: string;
      status?: string;
      purchase_units?: Array<{ amount?: { value?: string; currency_code?: string } }>;
    };
    const unit = orderJson.purchase_units?.[0]?.amount;
    const amount = Number(unit?.value || 0);
    const currency = String(unit?.currency_code || '').toUpperCase();
    const verified = orderJson.status === 'COMPLETED';
    return {
      verifiedPaid: verified,
      status: verified ? 'PAID' : 'PENDING',
      externalTxId: orderJson.id || params.externalSessionId,
      amount,
      currency,
      rawSummary: { id: orderJson.id, status: orderJson.status },
    };
  }

  throw new Error(`Server-side verification for ${gateway.display_name} requires official merchant credentials.`);
}
