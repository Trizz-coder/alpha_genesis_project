import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  capVolume,
  decideNextAction,
  initialState,
  krakenSign,
  swingConfig,
  type KrakenOrder,
  type SwingConfig,
} from './swingBot.ts';

const cfg: SwingConfig = {
  enabled: false,
  dryRun: true,
  keysConfigured: false,
  intervalMs: 900_000,
  maxNotionalCad: 60,
  swingPct: 0.04,
  baselineCad: 73_600,
};

function order(partial: Partial<KrakenOrder>): KrakenOrder {
  return {
    txid: 'TX1',
    status: 'open',
    descr: { pair: 'XXBTZCAD', type: 'sell', ordertype: 'limit', price: '76544', order: '' },
    vol: '0.00067000',
    vol_exec: '0',
    cost: '0',
    fee: '0',
    ...partial,
  };
}

test('signing matches Kraken HMAC-SHA512 scheme', () => {
  const secret = Buffer.from('test-secret-bytes').toString('base64');
  const path = '/0/private/AddOrder';
  const nonce = '1616492376594';
  const postData = `nonce=${nonce}&ordertype=limit&pair=XXBTZCAD&type=sell&volume=0.00067&price=76544&oflags=post`;
  const sha = crypto.createHash('sha256').update(nonce + postData).digest();
  const expected = crypto
    .createHmac('sha512', Buffer.from(secret, 'base64'))
    .update(path)
    .update(sha)
    .digest('base64');
  assert.equal(krakenSign(secret, path, nonce, postData), expected);
});

test('config defaults are safe: disabled + dry-run', () => {
  const saved = { ...process.env };
  delete process.env.SWING_BOT_ENABLED;
  delete process.env.SWING_BOT_DRY_RUN;
  delete process.env.SWING_KRAKEN_API_KEY;
  delete process.env.SWING_KRAKEN_API_SECRET;
  try {
    const c = swingConfig();
    assert.equal(c.enabled, false);
    assert.equal(c.dryRun, true);
    assert.equal(c.keysConfigured, false);
    assert.equal(c.maxNotionalCad, 60);
  } finally {
    process.env = saved;
  }
});

test('adopts existing resting sell instead of duplicating', () => {
  const action = decideNextAction({
    state: initialState(73_600),
    cfg,
    btcBalance: 0.0006772,
    cadBalance: 0,
    openOrders: [order({ txid: 'OJXOGR' })],
    closedOrders: [],
  });
  assert.equal(action.kind, 'adopt_order');
  assert.equal(action.txid, 'OJXOGR');
});

test('sell fill triggers buy-back 4% below sell price, capped', () => {
  const state = {
    ...initialState(73_600),
    stage: 'awaiting_sell_fill' as const,
    sellPriceCad: 76_544,
    orderTxid: 'OJXOGR',
  };
  const action = decideNextAction({
    state,
    cfg,
    btcBalance: 0.0006772,
    cadBalance: 51.08,
    openOrders: [],
    closedOrders: [order({ txid: 'OJXOGR', status: 'closed', vol_exec: '0.00067000', cost: '51.08' })],
  });
  assert.equal(action.kind, 'place_buy');
  assert.equal(action.priceCad, 73_482);
  assert.ok((action.volumeBtc ?? 0) * 73_482 <= 60);
});

test('cancelled tracked order halts instead of trading', () => {
  const state = {
    ...initialState(73_600),
    stage: 'awaiting_sell_fill' as const,
    sellPriceCad: 76_544,
    orderTxid: 'OJXOGR',
  };
  const action = decideNextAction({
    state,
    cfg,
    btcBalance: 0.00134,
    cadBalance: 0,
    openOrders: [],
    closedOrders: [order({ txid: 'OJXOGR', status: 'canceled', vol_exec: '0' })],
  });
  assert.equal(action.kind, 'halt');
});

test('idle start sells half at +4%, notional capped at 60 CAD', () => {
  const action = decideNextAction({
    state: initialState(73_600),
    cfg,
    btcBalance: 0.0013472,
    cadBalance: 0,
    openOrders: [],
    closedOrders: [],
  });
  assert.equal(action.kind, 'place_sell');
  assert.equal(action.priceCad, 76_544);
  assert.ok((action.volumeBtc ?? 0) <= 0.0006736);
  assert.equal(capVolume(1, 76_544, 60), Math.floor((60 / 76_544) * 1e8) / 1e8);
});
