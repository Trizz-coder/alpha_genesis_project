import assert from 'node:assert/strict';
import test from 'node:test';
import type { Candle } from '../src/engine/unifiedSevenAlgoEngine.ts';
import {
  NET_ENTRY_THRESHOLD,
  orchestrateSevenAlgos,
  pairSpreadZScore,
  regimeWeightsTable,
} from './sevenAlgoOrchestrator.ts';

function candles(closes: number[], vol = 10): Candle[] {
  return closes.map((close, i) => ({
    timestampMs: i * 3_600_000,
    open: close,
    high: close * 1.002,
    low: close * 0.998,
    close,
    volume: vol,
  }));
}
const flat = (n: number, p = 100) => Array.from({ length: n }, () => p);
const ramp = (n: number, from: number, step: number) =>
  Array.from({ length: n }, (_, i) => from + i * step);

test('all 7 algos vote, pairs/grid signal-only, VWAP risk-only with zero vote', () => {
  const o = orchestrateSevenAlgos({ candles: candles(ramp(120, 100, 0.1)), pairSpreadZ: 0 });
  assert.equal(o.votes.length, 7);
  const byId = Object.fromEntries(o.votes.map((v) => [v.algoId, v]));
  assert.equal(byId.STAT_ARB_PAIRS.role, 'signal-only');
  assert.equal(byId.MARKET_MAKING_GRID.role, 'signal-only');
  assert.equal(byId.VWAP_TWAP_EXECUTION.role, 'risk-only');
  assert.equal(byId.VWAP_TWAP_EXECUTION.score, 0);
  assert.equal(byId.VWAP_TWAP_EXECUTION.contribution, 0);
  assert.equal(byId.VWAP_TWAP_EXECUTION.effectiveWeight, 0);
});

test('strong uptrend nets BUY, strong downtrend nets SELL', () => {
  const up = orchestrateSevenAlgos({ candles: candles(ramp(120, 100, 0.3)), pairSpreadZ: 0 });
  assert.equal(up.decision, 'BUY');
  assert.ok(up.netScore >= NET_ENTRY_THRESHOLD);
  const down = orchestrateSevenAlgos({ candles: candles(ramp(120, 140, -0.3)), pairSpreadZ: 0 });
  assert.equal(down.decision, 'SELL');
  assert.ok(down.netScore <= -NET_ENTRY_THRESHOLD);
});

test('flat market is NO_TRADE inside threshold', () => {
  const o = orchestrateSevenAlgos({ candles: candles(flat(120)), pairSpreadZ: 0 });
  assert.equal(o.decision, 'NO_TRADE');
  assert.ok(Math.abs(o.netScore) < NET_ENTRY_THRESHOLD);
});

test('regime weights: trend algos louder in TREND, mean-reversion louder in MEAN_REVERT', () => {
  const w = regimeWeightsTable();
  assert.ok(w.TREND.TREND_FOLLOWING > w.MEAN_REVERT.TREND_FOLLOWING);
  assert.ok(w.MEAN_REVERT.MEAN_REVERSION > w.TREND.MEAN_REVERSION);
  assert.ok(w.HIGH_VOL_BREAKOUT.VOLATILITY_BREAKOUT > w.LOW_VOL_RANGE.VOLATILITY_BREAKOUT);
  assert.equal(w.TREND.VWAP_TWAP_EXECUTION, 0);
  // signal-only algos carry half base weight
  assert.ok(w.LOW_VOL_RANGE.MARKET_MAKING_GRID < 0.8 * 1.4);
});

test('ATR stop clamped to [1%, 2.5%]', () => {
  const calm = orchestrateSevenAlgos({ candles: candles(flat(120)), pairSpreadZ: 0 });
  assert.ok(calm.stopPct >= 0.01 && calm.stopPct <= 0.025);
  const wildCloses = ramp(120, 100, 0.1).map((c, i) => c * (i % 2 ? 1.05 : 0.95));
  const wild = orchestrateSevenAlgos({ candles: candles(wildCloses), pairSpreadZ: 0 });
  assert.equal(wild.stopPct, 0.025);
});

test('pair spread z-score sign and null on short data', () => {
  const btc = [...flat(49, 100), 110];
  const eth = flat(50, 10);
  const z = pairSpreadZScore(btc, eth);
  assert.ok(z !== null && z > 2);
  assert.equal(pairSpreadZScore(flat(10), flat(10)), null);
});

test('missing pairs data votes zero, decision still computed', () => {
  const o = orchestrateSevenAlgos({ candles: candles(ramp(120, 100, 0.3)), pairSpreadZ: null });
  const pairs = o.votes.find((v) => v.algoId === 'STAT_ARB_PAIRS');
  assert.equal(pairs?.score, 0);
  assert.match(pairs?.note ?? '', /unavailable/);
});
