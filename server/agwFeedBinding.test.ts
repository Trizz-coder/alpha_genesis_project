import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgwCashOutLockedError,
  assertAgwCashOutUnlocked,
  getAgwCashOutGate,
  resolveWrappedPriceCad,
  wrappedAmountToBaseUnits,
} from './agwFeedBinding.ts';

test('AGBTC price resolves strictly to BTC feed, never blended', () => {
  assert.equal(resolveWrappedPriceCad('AGBTC', { BTC: 71056.1, ETH: 3200 }), 71056.1);
});

test('AGETH price resolves strictly to ETH feed, never blended', () => {
  assert.equal(resolveWrappedPriceCad('AGETH', { BTC: 71056.1, ETH: 3200.5 }), 3200.5);
});

test('missing or invalid underlying price throws instead of inventing one', () => {
  assert.throws(() => resolveWrappedPriceCad('AGBTC', { ETH: 3200 }));
  assert.throws(() => resolveWrappedPriceCad('AGETH', { ETH: 0 }));
  assert.throws(() => resolveWrappedPriceCad('AGETH', { ETH: Number.NaN }));
});

test('decimals: AGBTC 8, AGETH 18, excess precision rejected', () => {
  assert.equal(wrappedAmountToBaseUnits('AGBTC', '0.00006999'), 6999n);
  assert.equal(wrappedAmountToBaseUnits('AGETH', '1.5'), 1500000000000000000n);
  assert.throws(() => wrappedAmountToBaseUnits('AGBTC', '0.000000001'));
  assert.throws(() => wrappedAmountToBaseUnits('AGETH', '0.0000000000000000001'));
  assert.throws(() => wrappedAmountToBaseUnits('AGBTC', '-1'));
});

test('gate is locked by default with no env set', () => {
  const gate = getAgwCashOutGate({});
  assert.equal(gate.reservesLive, false);
  assert.equal(gate.unlocked.AGBTC, false);
  assert.equal(gate.unlocked.AGETH, false);
  assert.throws(() => assertAgwCashOutUnlocked('AGBTC', {}), AgwCashOutLockedError);
  assert.throws(() => assertAgwCashOutUnlocked('AGETH', {}), AgwCashOutLockedError);
});

test('reserves flag alone does not unlock without contract addresses', () => {
  const env = { AGW_MAINNET_RESERVES_LIVE: 'true' };
  assert.throws(() => assertAgwCashOutUnlocked('AGBTC', env), AgwCashOutLockedError);
});

test('contract address alone does not unlock without reserves flag', () => {
  const env = { AGBTC_MAINNET_CONTRACT_ADDRESS: '0x1111111111111111111111111111111111111111' };
  assert.throws(() => assertAgwCashOutUnlocked('AGBTC', env), AgwCashOutLockedError);
});

test('zero or malformed contract address never unlocks', () => {
  const base = { AGW_MAINNET_RESERVES_LIVE: 'true' };
  assert.throws(
    () => assertAgwCashOutUnlocked('AGBTC', { ...base, AGBTC_MAINNET_CONTRACT_ADDRESS: '0x0000000000000000000000000000000000000000' }),
    AgwCashOutLockedError
  );
  assert.throws(
    () => assertAgwCashOutUnlocked('AGETH', { ...base, AGETH_MAINNET_CONTRACT_ADDRESS: 'not-an-address' }),
    AgwCashOutLockedError
  );
});

test('flag plus valid mainnet address unlocks that asset only', () => {
  const env = {
    AGW_MAINNET_RESERVES_LIVE: 'true',
    AGBTC_MAINNET_CONTRACT_ADDRESS: '0x1111111111111111111111111111111111111111',
  };
  assert.equal(
    assertAgwCashOutUnlocked('AGBTC', env),
    '0x1111111111111111111111111111111111111111'
  );
  assert.throws(() => assertAgwCashOutUnlocked('AGETH', env), AgwCashOutLockedError);
});
