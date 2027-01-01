import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OPERATOR_BOT_DEFAULT_LIMITS,
  OPERATOR_BOT_LIMIT_CEILINGS,
  botAccessDecision,
  validateOperatorLimits,
} from './botAccess.ts';

test('operator can access only their own bot', () => {
  const nicole = 'nikkicourtorielle@gmail.com';
  assert.equal(botAccessDecision(nicole, undefined).allowed, true);
  assert.equal(botAccessDecision(nicole, nicole).allowed, true);
  assert.equal(botAccessDecision(nicole, 'NIKKICOURTORIELLE@gmail.com').allowed, true);
  // Another operator's bot: refused.
  const cross = botAccessDecision(nicole, 'jtlovesnikki1980@gmail.com');
  assert.equal(cross.allowed, false);
  assert.equal(cross.status, 403);
  // Travis's bot / any other target: refused.
  assert.equal(botAccessDecision(nicole, 'northwavemobile@gmail.com').status, 403);
  // Signed out: refused.
  assert.equal(botAccessDecision(null, undefined).status, 401);
  assert.equal(botAccessDecision(null, nicole).status, 401);
});

test('default operator limits match Travis limits and pass ceilings', () => {
  assert.deepEqual(OPERATOR_BOT_DEFAULT_LIMITS, {
    bankrollCad: 30,
    perTradeCad: 10,
    maxTradesPerDay: 10,
    dailyLossStopCad: 3,
  });
  assert.equal(validateOperatorLimits(OPERATOR_BOT_DEFAULT_LIMITS), null);
  assert.equal(validateOperatorLimits({ ...OPERATOR_BOT_LIMIT_CEILINGS }), null);
  assert.equal(
    validateOperatorLimits({ bankrollCad: 10, perTradeCad: 5, maxTradesPerDay: 2, dailyLossStopCad: 1 }),
    null,
  );
});

test('operator limits cannot exceed hard ceilings', () => {
  const base = { ...OPERATOR_BOT_DEFAULT_LIMITS };
  assert.match(validateOperatorLimits({ ...base, bankrollCad: 101 }) ?? '', /Bankroll/);
  assert.match(validateOperatorLimits({ ...base, perTradeCad: 26 }) ?? '', /Per-trade/);
  assert.match(validateOperatorLimits({ ...base, maxTradesPerDay: 11 }) ?? '', /Trades per day/);
  assert.match(validateOperatorLimits({ ...base, dailyLossStopCad: 11 }) ?? '', /Daily loss/);
  assert.match(validateOperatorLimits({ ...base, perTradeCad: 31 }) ?? '', /Per-trade/);
  assert.match(
    validateOperatorLimits({ bankrollCad: 20, perTradeCad: 25, maxTradesPerDay: 5, dailyLossStopCad: 3 }) ?? '',
    /bankroll/,
  );
  assert.match(validateOperatorLimits({ ...base, bankrollCad: 0 }) ?? '', /positive/);
  assert.match(validateOperatorLimits({ ...base, maxTradesPerDay: 2.5 }) ?? '', /Trades per day/);
});
