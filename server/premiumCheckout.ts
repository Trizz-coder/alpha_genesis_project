// Alpha Genesis premium checkout — Stripe Checkout, gated OFF by default.
//
// Honesty / safety rules baked in:
//  - No Stripe account, key, or price is invented here. Travis supplies his
//    own Stripe account values in Render (alpha-genesis-env group), by NAME:
//      STRIPE_SECRET_KEY          (server-side only, never sent to browser)
//      STRIPE_PUBLISHABLE_KEY     (browser-safe; not required for hosted
//                                  Checkout, reported in status only)
//      STRIPE_PRICE_ALPHA_PRO     (Stripe Price ID, $19 CAD/month recurring)
//      STRIPE_PRICE_OPERATOR      (Stripe Price ID, $49 CAD/month recurring)
//      STRIPE_WEBHOOK_SECRET      (signing secret for the webhook below)
//      STRIPE_CHECKOUT_ENABLED    (must be exactly "true" to take payments)
//      ALPHA_PUBLIC_BASE_URL      (optional; https://alpha-genesis-project.onrender.com)
//    Legacy STRIPE_PREMIUM_PRICE_ID is still honoured as the Alpha Pro price.
//  - Until secret + that tier's price + webhook secret are present AND
//    STRIPE_CHECKOUT_ENABLED=true, every checkout attempt returns an honest
//    503 "checkout not wired / Stripe not configured" and NO payment is
//    taken. There is no fake checkout success anywhere in this file.
//  - The webhook secret is required before enabling so a paid subscription
//    actually grants the premium plan (alpha_user_plans) instead of taking
//    money for nothing. Test with Stripe TEST-mode keys/prices first.
//  - Premium is tool access only. It never promises profit or returns.
//  - Secret VALUES are never returned, logged, or compared in responses —
//    status reports presence booleans and env NAMES only.

import crypto from 'crypto';
import type express from 'express';

export type PremiumTierId = 'pro' | 'operator';

interface PremiumTier {
  id: PremiumTierId;
  name: string;
  priceCadMonthly: number;
  priceEnvName: string;
  legacyPriceEnvName?: string;
}

export const PREMIUM_TIERS: PremiumTier[] = [
  {
    id: 'pro',
    name: 'Alpha Pro',
    priceCadMonthly: 19,
    priceEnvName: 'STRIPE_PRICE_ALPHA_PRO',
    legacyPriceEnvName: 'STRIPE_PREMIUM_PRICE_ID',
  },
  {
    id: 'operator',
    name: 'Operator',
    priceCadMonthly: 49,
    priceEnvName: 'STRIPE_PRICE_OPERATOR',
  },
];

const SECRETS_LOCATION = 'Render Dashboard > alpha-genesis-env Environment Group';

function envValue(name: string): string {
  return (process.env[name] || '').trim();
}
function envPresent(name: string): boolean {
  return envValue(name).length > 0;
}

function tierPriceId(tier: PremiumTier): string {
  return (
    envValue(tier.priceEnvName) ||
    (tier.legacyPriceEnvName ? envValue(tier.legacyPriceEnvName) : '')
  );
}

export function stripeCheckoutEnabled(): boolean {
  return envValue('STRIPE_CHECKOUT_ENABLED').toLowerCase() === 'true';
}

export interface PremiumCheckoutStatus {
  ok: true;
  provider: 'stripe';
  /** True only when at least one tier can really take a payment. */
  checkoutReady: boolean;
  checkoutEnabled: boolean;
  stripeSecretConfigured: boolean;
  stripePublishableConfigured: boolean;
  stripeWebhookConfigured: boolean;
  tiers: {
    id: PremiumTierId;
    name: string;
    priceCadMonthly: number;
    currency: 'CAD';
    interval: 'month';
    priceEnvName: string;
    priceConfigured: boolean;
    checkoutReady: boolean;
  }[];
  /** Env NAMES still needed before checkout can take a payment. No values. */
  missingEnvNames: string[];
  note: string;
  disclaimer: string;
}

export function premiumCheckoutStatus(): PremiumCheckoutStatus {
  const secretConfigured = envPresent('STRIPE_SECRET_KEY');
  const webhookConfigured = envPresent('STRIPE_WEBHOOK_SECRET');
  const enabled = stripeCheckoutEnabled();

  const tiers = PREMIUM_TIERS.map((tier) => {
    const priceConfigured = tierPriceId(tier).length > 0;
    return {
      id: tier.id,
      name: tier.name,
      priceCadMonthly: tier.priceCadMonthly,
      currency: 'CAD' as const,
      interval: 'month' as const,
      priceEnvName: tier.priceEnvName,
      priceConfigured,
      checkoutReady: secretConfigured && webhookConfigured && enabled && priceConfigured,
    };
  });

  const missingEnvNames: string[] = [];
  if (!secretConfigured) missingEnvNames.push('STRIPE_SECRET_KEY');
  for (const tier of tiers) {
    if (!tier.priceConfigured) missingEnvNames.push(tier.priceEnvName);
  }
  if (!webhookConfigured) missingEnvNames.push('STRIPE_WEBHOOK_SECRET');
  if (!enabled) missingEnvNames.push('STRIPE_CHECKOUT_ENABLED');

  const checkoutReady = tiers.some((t) => t.checkoutReady);
  return {
    ok: true,
    provider: 'stripe',
    checkoutReady,
    checkoutEnabled: enabled,
    stripeSecretConfigured: secretConfigured,
    stripePublishableConfigured: envPresent('STRIPE_PUBLISHABLE_KEY'),
    stripeWebhookConfigured: webhookConfigured,
    tiers,
    missingEnvNames,
    disclaimer:
      'Premium payment \u2014 not a trading deposit. Paper/demo trading stays paper/demo.',
    note: checkoutReady
      ? 'Stripe checkout is enabled. You pay on Stripe\u2019s hosted page; premium is tool access only and never promises profit or returns.'
      : 'Checkout is not wired / Stripe is not configured yet \u2014 no payment is taken in the app. Premium is tool access only; no profit is promised.',
  };
}

function missingForTier(tier: PremiumTier): string[] {
  const needed: string[] = [];
  if (!envPresent('STRIPE_SECRET_KEY')) needed.push('STRIPE_SECRET_KEY');
  if (!tierPriceId(tier)) needed.push(tier.priceEnvName);
  if (!envPresent('STRIPE_WEBHOOK_SECRET')) needed.push('STRIPE_WEBHOOK_SECRET');
  if (!stripeCheckoutEnabled()) needed.push('STRIPE_CHECKOUT_ENABLED');
  return needed;
}

function notConfiguredError(tier: PremiumTier): string {
  const missing = missingForTier(tier).join(', ');
  return (
    `Checkout not wired / Stripe not configured for ${tier.name} ` +
    `($${tier.priceCadMonthly} CAD/month) \u2014 no payment was taken. ` +
    `Travis adds ${missing} in ${SECRETS_LOCATION} to enable it.`
  );
}

interface CheckoutDeps {
  sessionFromRequest: (req: express.Request) => { sub: string; email: string } | null;
  getAlphaDbPool: () => {
    query: (text: string, params?: unknown[]) => Promise<unknown>;
  } | null;
}

export function resolvePublicOrigin(
  configured: string,
  hostHeader = '',
  protoHeader = 'https'
): string {
  const clean = (configured || '').trim();
  if (/^https?:\/\/[^/\s]+/.test(clean)) return clean.replace(/\/+$/, '');
  const host = hostHeader.trim();
  const proto = (protoHeader || 'https').split(',')[0].trim() || 'https';
  return host ? `${proto}://${host}` : 'https://alpha-genesis-project.onrender.com';
}

function publicOrigin(req: express.Request): string {
  return resolvePublicOrigin(
    envValue('ALPHA_PUBLIC_BASE_URL') ||
      envValue('APP_PUBLIC_URL') ||
      envValue('APP_URL') ||
      envValue('RENDER_EXTERNAL_URL'),
    String(req.headers['x-forwarded-host'] || req.headers.host || ''),
    String(req.headers['x-forwarded-proto'] || 'https')
  );
}

/** Stripe subscription status -> Alpha plan. Only paid-up states keep premium. */
export function planForSubscriptionStatus(
  status: string
): 'premium' | 'free' {
  return status === 'active' || status === 'trialing' ? 'premium' : 'free';
}

/** Verify a Stripe webhook signature header against the raw request body. */
export function verifyStripeSignature(
  rawBody: Buffer,
  signatureHeader: string,
  webhookSecret: string,
  toleranceSeconds = 300
): boolean {
  if (!webhookSecret || !signatureHeader) return false;
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of signatureHeader.split(',')) {
    const [key, value] = part.split('=', 2);
    if (key?.trim() === 't') timestamp = (value || '').trim();
    if (key?.trim() === 'v1' && value) signatures.push(value.trim());
  }
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || signatures.length === 0) return false;
  if (Math.abs(Date.now() / 1000 - ts) > toleranceSeconds) return false;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  return signatures.some((sig) => {
    const sigBuf = Buffer.from(sig, 'utf8');
    return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
  });
}

interface DbPool {
  query: (text: string, params?: unknown[]) => Promise<any>;
}

let stripeSchemaReady: Promise<void> | null = null;
async function ensureStripeSchema(pool: DbPool): Promise<void> {
  if (!stripeSchemaReady) {
    stripeSchemaReady = (async () => {
      await pool.query(
        `CREATE TABLE IF NOT EXISTS alpha_user_plans (
           user_id TEXT PRIMARY KEY,
           email TEXT NOT NULL UNIQUE,
           plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','premium','owner')),
           updated_by TEXT,
           updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
         )`
      );
      await pool.query(
        `ALTER TABLE alpha_user_plans
           ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT,
           ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT,
           ADD COLUMN IF NOT EXISTS stripe_subscription_status TEXT,
           ADD COLUMN IF NOT EXISTS stripe_tier TEXT,
           ADD COLUMN IF NOT EXISTS plan_tier TEXT`
      );
      await pool.query(
        `CREATE TABLE IF NOT EXISTS alpha_stripe_events (
           event_id TEXT PRIMARY KEY,
           event_type TEXT NOT NULL,
           processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
         )`
      );
    })().catch((err) => {
      stripeSchemaReady = null;
      throw err;
    });
  }
  await stripeSchemaReady;
}

interface StripePlanUpdate {
  email: string;
  userId: string;
  plan: 'free' | 'premium';
  tier: string;
  customerId?: string;
  subscriptionId?: string;
  subscriptionStatus?: string;
  updatedBy: string;
}

async function applyStripePlan(
  deps: CheckoutDeps,
  update: StripePlanUpdate
): Promise<boolean> {
  const pool = deps.getAlphaDbPool() as DbPool | null;
  if (!pool) return false;
  await ensureStripeSchema(pool);

  // Find the existing row by user, email, or Stripe IDs so a webhook for a
  // subscription still lands on the right account even if metadata is thin.
  const found = await pool.query(
    `SELECT user_id, email FROM alpha_user_plans
      WHERE ($1 <> '' AND user_id = $1)
         OR ($2 <> '' AND lower(email) = $2)
         OR ($3 <> '' AND stripe_customer_id = $3)
         OR ($4 <> '' AND stripe_subscription_id = $4)
      LIMIT 1`,
    [
      update.userId || '',
      (update.email || '').toLowerCase(),
      update.customerId || '',
      update.subscriptionId || '',
    ]
  );
  const existing = found.rows?.[0] as { user_id: string; email: string } | undefined;
  const email = (update.email || existing?.email || '').toLowerCase();
  if (!email) return false;
  const userId = existing?.user_id || update.userId || `email:${email}`;

  await pool.query(
    `INSERT INTO alpha_user_plans
       (user_id, email, plan, updated_by, updated_at,
        stripe_customer_id, stripe_subscription_id,
        stripe_subscription_status, stripe_tier, plan_tier)
     VALUES ($1,$2,$3,$4,now(),$5,$6,$7,$8,
        CASE WHEN $3 = 'premium' THEN $8 ELSE NULL END)
     ON CONFLICT (user_id) DO UPDATE SET
       email = EXCLUDED.email,
       plan = CASE WHEN alpha_user_plans.plan = 'owner'
                   THEN 'owner' ELSE EXCLUDED.plan END,
       updated_by = EXCLUDED.updated_by,
       updated_at = now(),
       stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, alpha_user_plans.stripe_customer_id),
       stripe_subscription_id = COALESCE(EXCLUDED.stripe_subscription_id, alpha_user_plans.stripe_subscription_id),
       stripe_subscription_status = COALESCE(EXCLUDED.stripe_subscription_status, alpha_user_plans.stripe_subscription_status),
       stripe_tier = COALESCE(EXCLUDED.stripe_tier, alpha_user_plans.stripe_tier),
       plan_tier = CASE WHEN alpha_user_plans.plan = 'owner' THEN 'owner'
                        WHEN EXCLUDED.plan = 'premium' THEN EXCLUDED.plan_tier
                        ELSE NULL END`,
    [
      userId,
      email,
      update.plan,
      update.updatedBy,
      update.customerId || null,
      update.subscriptionId || null,
      update.subscriptionStatus || null,
      update.tier || null,
    ]
  );
  return true;
}

async function stripeCustomerIdFor(
  deps: CheckoutDeps,
  userId: string,
  email: string
): Promise<string> {
  const pool = deps.getAlphaDbPool() as DbPool | null;
  if (!pool) return '';
  await ensureStripeSchema(pool);
  const found = await pool.query(
    `SELECT stripe_customer_id FROM alpha_user_plans
      WHERE user_id = $1 OR lower(email) = $2 LIMIT 1`,
    [userId, email.toLowerCase()]
  );
  return String(found.rows?.[0]?.stripe_customer_id || '');
}

export function registerPremiumCheckoutRoutes(
  app: express.Express,
  deps: CheckoutDeps
): void {
  // Public, honest status: booleans + env names only, never secret values.
  app.get('/api/premium/checkout/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(premiumCheckoutStatus());
  });

  // Create a hosted Stripe Checkout Session for one tier. Gated: returns
  // 503 and takes no payment until fully configured + explicitly enabled.
  app.post('/api/premium/checkout/session', async (req, res) => {
    const tierId = String(req.body?.tier || '').trim().toLowerCase();
    const tier = PREMIUM_TIERS.find((t) => t.id === tierId);
    if (!tier) {
      res.status(400).json({
        ok: false,
        error: 'Choose a premium tier: "pro" (Alpha Pro $19 CAD/month) or "operator" (Operator $49 CAD/month). No payment was taken.',
      });
      return;
    }

    const status = premiumCheckoutStatus();
    const tierStatus = status.tiers.find((t) => t.id === tier.id);
    if (!tierStatus?.checkoutReady) {
      res.status(503).json({
        ok: false,
        checkoutReady: false,
        tier: tier.id,
        missingEnvNames: missingForTier(tier),
        error: notConfiguredError(tier),
      });
      return;
    }

    const session = deps.sessionFromRequest(req);
    if (!session?.email) {
      res.status(401).json({
        ok: false,
        error: 'Sign in to Alpha Genesis before upgrading, so premium attaches to your account. No payment was taken.',
      });
      return;
    }

    const origin = publicOrigin(req);
    const form = new URLSearchParams();
    form.set('mode', 'subscription');
    form.set('line_items[0][price]', tierPriceId(tier));
    form.set('line_items[0][quantity]', '1');
    const existingCustomerId = await stripeCustomerIdFor(
      deps,
      session.sub,
      session.email
    ).catch(() => '');
    if (existingCustomerId) form.set('customer', existingCustomerId);
    else form.set('customer_email', session.email);
    form.set('client_reference_id', session.sub);
    form.set('success_url', `${origin}/?checkout=success&tier=${tier.id}#growth`);
    form.set('cancel_url', `${origin}/?checkout=cancelled&tier=${tier.id}#growth`);
    form.set('metadata[tier]', tier.id);
    form.set('metadata[email]', session.email.toLowerCase());
    form.set('metadata[user_id]', session.sub);
    form.set('subscription_data[metadata][tier]', tier.id);
    form.set('subscription_data[metadata][email]', session.email.toLowerCase());
    form.set('subscription_data[metadata][user_id]', session.sub);

    try {
      const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${envValue('STRIPE_SECRET_KEY')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
      const json = (await stripeRes.json().catch(() => ({}))) as {
        url?: string;
        error?: { message?: string };
      };
      if (!stripeRes.ok || !json.url) {
        // Stripe's message only — never echo keys or price IDs back.
        res.status(502).json({
          ok: false,
          error: `Stripe did not create a checkout session: ${json.error?.message || 'unknown error'}. No payment was taken.`,
        });
        return;
      }
      res.json({ ok: true, tier: tier.id, checkoutUrl: json.url });
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Could not reach Stripe to start checkout. No payment was taken.',
      });
    }
  });


  // Stripe Customer Portal: manage/cancel an existing subscription.
  // Card details stay on Stripe; Alpha never sees them.
  app.post('/api/premium/portal', async (req, res) => {
    const session = deps.sessionFromRequest(req);
    if (!session?.email) {
      res.status(401).json({
        ok: false,
        error: 'Sign in to Alpha Genesis before managing premium.',
      });
      return;
    }
    if (!envPresent('STRIPE_SECRET_KEY')) {
      res.status(503).json({
        ok: false,
        missingEnvNames: ['STRIPE_SECRET_KEY'],
        error:
          'Stripe is not configured yet \u2014 no payment or change was made. ' +
          `Travis adds STRIPE_SECRET_KEY in ${SECRETS_LOCATION}.`,
      });
      return;
    }
    let customerId = '';
    try {
      customerId = await stripeCustomerIdFor(deps, session.sub, session.email);
    } catch {
      customerId = '';
    }
    if (!customerId) {
      res.status(404).json({
        ok: false,
        error:
          'No Stripe subscription is linked to your Alpha account yet. ' +
          'Upgrade to Alpha Pro or Operator first; nothing was charged.',
      });
      return;
    }
    const form = new URLSearchParams();
    form.set('customer', customerId);
    form.set('return_url', `${publicOrigin(req)}/#growth`);
    try {
      const stripeRes = await fetch(
        'https://api.stripe.com/v1/billing_portal/sessions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${envValue('STRIPE_SECRET_KEY')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        }
      );
      const json = (await stripeRes.json().catch(() => ({}))) as {
        url?: string;
        error?: { message?: string };
      };
      if (!stripeRes.ok || !json.url) {
        res.status(502).json({
          ok: false,
          error: `Stripe did not open the customer portal: ${json.error?.message || 'unknown error'}.`,
        });
        return;
      }
      res.json({ ok: true, portalUrl: json.url });
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Could not reach Stripe to open the customer portal.',
      });
    }
  });

  // Stripe webhook: grants/removes the premium plan. Requires the raw body
  // captured in server.ts (express.json verify) for signature checking.
  app.post('/api/premium/checkout/webhook', async (req, res) => {
    const webhookSecret = envValue('STRIPE_WEBHOOK_SECRET');
    if (!webhookSecret) {
      res.status(503).json({
        ok: false,
        error: 'Stripe webhook is not configured \u2014 STRIPE_WEBHOOK_SECRET is not set. Nothing was changed.',
      });
      return;
    }
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
    const signature = String(req.headers['stripe-signature'] || '');
    if (!rawBody || !verifyStripeSignature(rawBody, signature, webhookSecret)) {
      res.status(400).json({ ok: false, error: 'Invalid Stripe webhook signature.' });
      return;
    }

    const event = req.body as {
      id?: string;
      type?: string;
      data?: { object?: Record<string, unknown> };
    };
    const object = event?.data?.object || {};
    const metadata = (object.metadata || {}) as Record<string, string>;
    const email = String(metadata.email || object.customer_email || '')
      .trim()
      .toLowerCase();
    const userId = String(metadata.user_id || object.client_reference_id || '');
    const tier = String(metadata.tier || 'premium');
    const customerId = String(object.customer || '');
    const isSubscriptionEvent = String(event.type || '').startsWith(
      'customer.subscription.'
    );
    const subscriptionId = String(
      isSubscriptionEvent ? object.id || '' : object.subscription || ''
    );
    const subscriptionStatus = String(object.status || '');

    const pool = deps.getAlphaDbPool() as DbPool | null;
    let claimedEventId = '';
    try {
      // Idempotency: claim the event ID first. A duplicate delivery is
      // acknowledged without re-applying; if handling fails we release the
      // claim so Stripe's retry can process it.
      if (pool && event.id) {
        await ensureStripeSchema(pool);
        const claimed = await pool.query(
          `INSERT INTO alpha_stripe_events (event_id, event_type)
           VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING
           RETURNING event_id`,
          [event.id, String(event.type || 'unknown')]
        );
        if (!claimed.rows?.length) {
          res.json({ ok: true, received: true, duplicate: true });
          return;
        }
        claimedEventId = event.id;
      }

      if (event.type === 'checkout.session.completed') {
        // Only grant when Stripe says the session is paid / complete.
        const paymentStatus = String(object.payment_status || '');
        const sessionStatus = String(object.status || '');
        if (paymentStatus === 'paid' || sessionStatus === 'complete') {
          await applyStripePlan(deps, {
            email,
            userId,
            plan: 'premium',
            tier,
            customerId,
            subscriptionId,
            subscriptionStatus: 'active',
            updatedBy: `stripe:${tier}`,
          });
        }
      } else if (
        event.type === 'customer.subscription.updated' ||
        event.type === 'customer.subscription.created'
      ) {
        await applyStripePlan(deps, {
          email,
          userId,
          plan: planForSubscriptionStatus(subscriptionStatus),
          tier,
          customerId,
          subscriptionId,
          subscriptionStatus,
          updatedBy: `stripe:${tier}:${subscriptionStatus || 'updated'}`,
        });
      } else if (event.type === 'customer.subscription.deleted') {
        await applyStripePlan(deps, {
          email,
          userId,
          plan: 'free',
          tier,
          customerId,
          subscriptionId,
          subscriptionStatus: subscriptionStatus || 'canceled',
          updatedBy: `stripe:cancelled:${tier}`,
        });
      }
      // All other event types are acknowledged and ignored.
      res.json({ ok: true, received: true });
    } catch {
      if (pool && claimedEventId) {
        await pool
          .query('DELETE FROM alpha_stripe_events WHERE event_id = $1', [
            claimedEventId,
          ])
          .catch(() => undefined);
      }
      // 500 makes Stripe retry delivery instead of losing the grant.
      res.status(500).json({ ok: false, error: 'Webhook handling failed; Stripe will retry.' });
    }
  });
}
