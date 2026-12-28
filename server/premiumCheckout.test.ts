import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  planForSubscriptionStatus,
  premiumCheckoutStatus,
  resolvePublicOrigin,
  verifyStripeSignature,
} from './premiumCheckout.ts';

const STRIPE_ENV = [
  'STRIPE_SECRET_KEY',
  'STRIPE_PUBLISHABLE_KEY',
  'STRIPE_PRICE_ALPHA_PRO',
  'STRIPE_PRICE_OPERATOR',
  'STRIPE_PREMIUM_PRICE_ID',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_CHECKOUT_ENABLED',
];

function withEnv(values: Record<string, string>, fn: () => void) {
  const saved = new Map(STRIPE_ENV.map((name) => [name, process.env[name]]));
  try {
    for (const name of STRIPE_ENV) delete process.env[name];
    Object.assign(process.env, values);
    fn();
  } finally {
    for (const name of STRIPE_ENV) {
      const value = saved.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test('status is honestly not-configured with no Stripe env', () => {
  withEnv({}, () => {
    const status = premiumCheckoutStatus();
    assert.equal(status.checkoutReady, false);
    assert.equal(status.checkoutEnabled, false);
    assert.deepEqual(status.missingEnvNames, [
      'STRIPE_SECRET_KEY',
      'STRIPE_PRICE_ALPHA_PRO',
      'STRIPE_PRICE_OPERATOR',
      'STRIPE_WEBHOOK_SECRET',
      'STRIPE_CHECKOUT_ENABLED',
    ]);
    assert.match(status.disclaimer, /not a trading deposit/);
    assert.equal(status.tiers[0].priceCadMonthly, 19);
    assert.equal(status.tiers[1].priceCadMonthly, 49);
  });
});

test('status is ready only when secret, prices, webhook and enabled flag are set', () => {
  withEnv(
    {
      STRIPE_SECRET_KEY: 'sk_test_dummy',
      STRIPE_PRICE_ALPHA_PRO: 'price_dummy_pro',
      STRIPE_PRICE_OPERATOR: 'price_dummy_operator',
      STRIPE_WEBHOOK_SECRET: 'whsec_dummy',
      STRIPE_CHECKOUT_ENABLED: 'true',
    },
    () => {
      const status = premiumCheckoutStatus();
      assert.equal(status.checkoutReady, true);
      assert.deepEqual(status.missingEnvNames, []);
      assert.ok(status.tiers.every((tier) => tier.checkoutReady));
      // Status never leaks secret values.
      assert.ok(!JSON.stringify(status).includes('sk_test_dummy'));
      assert.ok(!JSON.stringify(status).includes('whsec_dummy'));
    }
  );
});

test('legacy STRIPE_PREMIUM_PRICE_ID still counts as the Alpha Pro price', () => {
  withEnv(
    {
      STRIPE_SECRET_KEY: 'sk_test_dummy',
      STRIPE_PREMIUM_PRICE_ID: 'price_dummy_legacy',
      STRIPE_WEBHOOK_SECRET: 'whsec_dummy',
      STRIPE_CHECKOUT_ENABLED: 'true',
    },
    () => {
      const status = premiumCheckoutStatus();
      assert.equal(status.tiers[0].checkoutReady, true);
      assert.equal(status.tiers[1].checkoutReady, false);
    }
  );
});

test('subscription status mapping keeps premium only for paid-up states', () => {
  assert.equal(planForSubscriptionStatus('active'), 'premium');
  assert.equal(planForSubscriptionStatus('trialing'), 'premium');
  for (const status of [
    'past_due',
    'canceled',
    'unpaid',
    'incomplete',
    'incomplete_expired',
    'paused',
    '',
  ]) {
    assert.equal(planForSubscriptionStatus(status), 'free', status);
  }
});

test('webhook signature verification accepts valid and rejects tampered/old', () => {
  const secret = 'whsec_test_dummy';
  const body = Buffer.from(JSON.stringify({ id: 'evt_test', type: 'x' }));
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.`)
    .update(body)
    .digest('hex');
  assert.equal(verifyStripeSignature(body, `t=${ts},v1=${sig}`, secret), true);
  assert.equal(
    verifyStripeSignature(Buffer.from('tampered'), `t=${ts},v1=${sig}`, secret),
    false
  );
  assert.equal(verifyStripeSignature(body, `t=${ts},v1=${sig}`, 'whsec_wrong'), false);
  const oldTs = ts - 3600;
  const oldSig = crypto
    .createHmac('sha256', secret)
    .update(`${oldTs}.`)
    .update(body)
    .digest('hex');
  assert.equal(
    verifyStripeSignature(body, `t=${oldTs},v1=${oldSig}`, secret),
    false
  );
  assert.equal(verifyStripeSignature(body, '', secret), false);
});

test('public origin prefers configured ALPHA_PUBLIC_BASE_URL value', () => {
  assert.equal(
    resolvePublicOrigin('https://alpha-genesis-project.onrender.com/'),
    'https://alpha-genesis-project.onrender.com'
  );
  assert.equal(resolvePublicOrigin('', 'example.test', 'https'), 'https://example.test');
  assert.equal(
    resolvePublicOrigin('not a url'),
    'https://alpha-genesis-project.onrender.com'
  );
});
