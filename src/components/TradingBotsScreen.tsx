import React, { useEffect, useState } from 'react';
import { AlertTriangle, Bot, CheckCircle2, Lock, Play, RefreshCw, ShieldAlert, Unlock } from 'lucide-react';
import { CryptoAppState, CryptoSymbol, MarketAsset } from '../engine/cryptoPlatformSimulator';
import { PriceBar } from '../engine/tradeInsights';
import {
  ArbitrageScanRow,
  BotTradeRecord,
  SignalBotConfig,
  TradingBotsState,
  checkLiveTradingTripleGate,
  evaluateArbitrageRow,
  runSignalBotCycle,
} from '../engine/tradingBotsEngine';
import { TokenBadge } from './TokenBadges';
import { ArbitrageAuditTool } from './ArbitrageAuditTool';
import { ArbitrageAuditView, ArbitrageRiskDisclosureFooter } from './ArbitrageAuditView';
import { InteractiveBrokersOwnerCard } from './InteractiveBrokersOwnerCard';
import { UnifiedSevenAlgoPanel } from './UnifiedSevenAlgoPanel';
import { evaluateTradeGuardrails, loadRiskPolicy } from '../engine/tradeGuardrails';
import type { User as FirebaseUser } from 'firebase/auth';
import { fetchJson } from '../services/fetchJson';
import {
  ServerKeysStatus,
  UNCHECKED_SERVER_KEYS,
  fetchServerKeysStatus,
} from '../services/serverKeysStatus';

interface TradingBotsScreenProps {
  markets: MarketAsset[];
  cryptoState: CryptoAppState;
  botsState: TradingBotsState;
  walletConnected: boolean;
  firebaseUser?: FirebaseUser | null;
  onUpdateBotsState: (next: TradingBotsState) => void;
  onApplyCryptoState: (next: CryptoAppState) => void;
  onRecordError?: (source: string, message: string) => void;
}

const ALL_COINS: CryptoSymbol[] = ['BTC', 'ETH', 'SOL', 'DOT', 'ATOM', 'USDC', 'AGW'];

export const TradingBotsScreen: React.FC<TradingBotsScreenProps> = ({
  markets,
  cryptoState,
  botsState,
  walletConnected,
  firebaseUser,
  onUpdateBotsState,
  onApplyCryptoState,
  onRecordError,
}) => {
  const [scanSymbol, setScanSymbol] = useState<CryptoSymbol>('BTC');
  const [auditSymbol, setAuditSymbol] = useState<ArbitrageScanRow['symbol']>('BTC');
  const [serverKeys, setServerKeys] = useState<ServerKeysStatus>(UNCHECKED_SERVER_KEYS);
  const secretsConfigured = serverKeys.tradingKeysConfigured;
  const [arbRows, setArbRows] = useState<ArbitrageScanRow[]>([]);
  const [arbFetchedAt, setArbFetchedAt] = useState<string | null>(null);
  const [loadingArb, setLoadingArb] = useState(false);
  const [runningBotId, setRunningBotId] = useState<string | null>(null);
  const [botFeedback, setBotFeedback] = useState<string | null>(null);
  const [botStepUpConfirmed, setBotStepUpConfirmed] = useState(false);

  useEffect(() => {
    // Gate 2 = ALPHA_SECRET_KEY + OWNER_API_TOKEN on the server.
    // ALPHA_AI_API_KEY is AI-only and must not lock trading gates.
    fetchServerKeysStatus()
      .then(setServerKeys)
      .catch(() =>
        setServerKeys({
          ...UNCHECKED_SERVER_KEYS,
          checked: true,
          detail:
            'Locked: could not reach the server keys check. Verify ALPHA_SECRET_KEY and OWNER_API_TOKEN in Render Dashboard > alpha-genesis-env Environment Group.',
        })
      );
  }, []);

  const refreshArbitrage = async () => {
    setLoadingArb(true);
    try {
      const data = await fetchJson<{ fetchedAt?: string; rows?: ArbitrageScanRow[] }>(
        '/api/crypto/arbitrage'
      );
      if (Array.isArray(data.rows)) {
        setArbRows(data.rows);
        setArbFetchedAt(data.fetchedAt || new Date().toISOString());
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Arbitrage feed request failed';
      onRecordError?.('Arbitrage Scanner', msg);
    } finally {
      setLoadingArb(false);
    }
  };

  useEffect(() => {
    void refreshArbitrage();
  }, []);

  const gate = checkLiveTradingTripleGate({
    walletConnected,
    secretsConfigured,
    secretsDetail: serverKeys.detail,
    ownerLiveSwitch: botsState.ownerLiveSwitch,
  });

  const updateSignalBot = (botId: string, patch: Partial<SignalBotConfig>) => {
    onUpdateBotsState({
      ...botsState,
      signalBots: botsState.signalBots.map((b) => (b.id === botId ? { ...b, ...patch } : b)),
    });
  };

  const toggleAllowedCoin = (bot: SignalBotConfig, sym: CryptoSymbol) => {
    const exists = bot.allowedCoins.includes(sym);
    const nextCoins = exists
      ? bot.allowedCoins.filter((c) => c !== sym)
      : [...bot.allowedCoins, sym];
    updateSignalBot(bot.id, { allowedCoins: nextCoins });
  };

  const handleRunBot = async (bot: SignalBotConfig) => {
    setRunningBotId(bot.id);
    setBotFeedback(null);
    try {
      const asset = markets.find((m) => m.symbol === scanSymbol) || markets[0];
      const data = await fetchJson<{ bars?: PriceBar[] }>(
        `/api/crypto/bars/${encodeURIComponent(scanSymbol)}`
      );
      const bars = Array.isArray(data.bars) ? data.bars : [];

      const res = runSignalBotCycle({
        bot,
        symbol: scanSymbol,
        currentPrice: asset?.priceUsd || 0,
        bars,
        cryptoState,
      });

      const nowStr = new Date().toLocaleTimeString('en-US', { hour12: false });
      const policy = loadRiskPolicy();
      let guardrailBlockedMsg: string | null = null;

      if (res.ok && res.trade && (res.trade.side === 'BUY' || res.trade.side === 'SELL')) {
        const grossCryptoUsd = markets.reduce(
          (acc, m) => acc + (cryptoState.balances[m.symbol] ?? 0) * m.priceUsd,
          0
        );
        const totalEquityUsd = cryptoState.fiatUsdBalance + grossCryptoUsd;
        const symbolBalance = cryptoState.balances[scanSymbol] ?? 0;
        const currentSymbolExposureUsd = symbolBalance * (asset?.priceUsd || res.trade.priceUsd);

        const verdict = evaluateTradeGuardrails(
          {
            orderId: res.trade.id,
            symbol: scanSymbol,
            side: res.trade.side,
            quantity: res.trade.quantity,
            estimatedPriceUsd: res.trade.priceUsd,
            source: 'AI_COPILOT',
            userExplicitlyConfirmed: botStepUpConfirmed,
            isMarketOpen: true, // Crypto markets trade 24/7
          },
          {
            totalEquityUsd,
            settledBuyingPowerUsd: cryptoState.fiatUsdBalance,
            realizedPnlTodayUsd: 0,
            currentSymbolExposureUsd,
            kycVerified: true,
            isDemoEnvironment: !gate.liveAllowed,
          },
          policy
        );

        if (!verdict.approved) {
          guardrailBlockedMsg = `Risk Guardrail Blocked (${bot.name}): ${verdict.reasons.join(' ')}`;
        }
      }

      if (guardrailBlockedMsg) {
        const nextBots: TradingBotsState = {
          ...botsState,
          signalBots: botsState.signalBots.map((b) =>
            b.id === bot.id
              ? {
                  ...b,
                  lastRunAt: nowStr,
                  lastDecision: 'GUARDRAIL BLOCKED',
                  lastExplanation: guardrailBlockedMsg,
                }
              : b
          ),
        };
        onUpdateBotsState(nextBots);
        setBotFeedback(guardrailBlockedMsg);
        return;
      }

      const nextBots: TradingBotsState = {
        ...botsState,
        signalBots: botsState.signalBots.map((b) =>
          b.id === bot.id
            ? {
                ...b,
                lastRunAt: nowStr,
                lastDecision: res.decisionLabel,
                lastExplanation: res.explanation,
              }
            : b
        ),
        tradeHistory: res.trade ? [res.trade, ...botsState.tradeHistory] : botsState.tradeHistory,
      };

      if (res.ok) {
        onApplyCryptoState(res.cryptoNext);
      }
      onUpdateBotsState(nextBots);
      setBotFeedback(res.explanation);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Signal bot evaluation error';
      onRecordError?.('Signal Bot', msg);
      setBotFeedback(msg);
    } finally {
      setRunningBotId(null);
    }
  };

  const handlePaperArbitrage = (row: ArbitrageScanRow) => {
    if (!botsState.arbitrageBot.enabled) {
      setBotFeedback('Enable the Arbitrage Scanner Bot switch first before logging a Paper trade.');
      return;
    }
    const evalRes = evaluateArbitrageRow(row, botsState.arbitrageBot);
    if (row.liveVenuesCount < 2 || !row.bestBuyPrice) {
      setBotFeedback(`Cannot run ${row.symbol} Paper trade arbitrage: fewer than 2 live venue quotes.`);
      return;
    }

    const qty = Number((botsState.arbitrageBot.tradeNotionalUsd / row.bestBuyPrice).toFixed(4));
    const policy = loadRiskPolicy();
    const grossCryptoUsd = markets.reduce(
      (acc, m) => acc + (cryptoState.balances[m.symbol] ?? 0) * m.priceUsd,
      0
    );
    const totalEquityUsd = cryptoState.fiatUsdBalance + grossCryptoUsd;
    const arbVerdict = evaluateTradeGuardrails(
      {
        orderId: `arb-${Date.now()}`,
        symbol: row.symbol,
        side: 'BUY',
        quantity: qty,
        estimatedPriceUsd: row.bestBuyPrice,
        source: 'AI_COPILOT',
        userExplicitlyConfirmed: botStepUpConfirmed,
        isMarketOpen: true,
      },
      {
        totalEquityUsd,
        settledBuyingPowerUsd: Math.max(cryptoState.fiatUsdBalance, botsState.arbitrageBot.tradeNotionalUsd),
        realizedPnlTodayUsd: 0,
        currentSymbolExposureUsd: (cryptoState.balances[row.symbol] ?? 0) * row.bestBuyPrice,
        kycVerified: true,
        isDemoEnvironment: !gate.liveAllowed,
      },
      policy
    );
    if (!arbVerdict.approved) {
      setBotFeedback(`Risk Guardrail Blocked (${row.symbol} Arbitrage): ${arbVerdict.reasons.join(' ')}`);
      return;
    }

    const trade: BotTradeRecord = {
      id: `arb-${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
      mode: 'Paper trade',
      botId: 'bot-arbitrage',
      botName: 'Cross-Venue Arbitrage Scanner',
      kind: 'Arbitrage',
      symbol: row.symbol,
      side: 'ARB',
      quantity: qty,
      priceUsd: row.bestBuyPrice,
      grossGapPct: Number(row.grossGapPct.toFixed(3)),
      feesUsd: Number(evalRes.totalFeesUsd.toFixed(2)),
      netAfterFeeUsd: Number(evalRes.netAfterFeeUsd.toFixed(2)),
      reason: `Paper trade: Buy ${row.bestBuyVenue} ($${row.bestBuyPrice.toFixed(2)}) -> Sell ${row.bestSellVenue} ($${row.bestSellPrice?.toFixed(2)}). ${evalRes.verdict}`,
    };

    onUpdateBotsState({
      ...botsState,
      tradeHistory: [trade, ...botsState.tradeHistory],
    });
    setBotFeedback(trade.reason);
  };

  return (
    <div className="space-y-6">
      {/* Mandatory Verbatim Risk Disclosure & Arbitrage Execution Disclosure */}
      <div className="glass-panel rounded-xl border-amber-500/35 p-4 text-xs text-amber-950 dark:text-amber-100 flex items-start gap-2.5">
        <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <div className="space-y-1.5">
          <div className="font-semibold text-sm">
            Trading bots can lose money. Signals are not guaranteed financial advice. Paper trading uses simulated money and does not predict real results.
          </div>
          <p className="opacity-90">
            All bots default to <strong>Paper trade</strong> execution against simulated balances. Live execution stays strictly locked until all 3 independent gates pass.
          </p>
          <p className="opacity-90">
            <strong>Permanent Arbitrage Simulation Disclosure:</strong> Arbitrage profit and loss calculations compute the snapshot spot spread between venues (<span className="font-mono">Gross Gap = Notional × (Sell − Buy) / Buy</span>) minus estimated Leg 1 buy and Leg 2 sell fees (<span className="font-mono">Net Paper P&amp;L = Gross Gap − 2-Leg Fees</span>). These simulated <strong>Paper</strong> results are hypothetical and <strong>do not reflect actual live market execution outcomes</strong> (they omit slippage, order-book liquidity depth, execution latency, and pre-funded dual-venue settlement risk).
          </p>
        </div>
      </div>

      {/* Triple-Gated Live Trading Lock */}
      <section className="glass-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            {gate.liveAllowed ? (
              <Unlock className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0" />
            ) : (
              <Lock className="h-5 w-5 text-slate-600 dark:text-slate-300 shrink-0" />
            )}
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Live Trading Safety Lock · Current Mode:{' '}
                <span className={gate.liveAllowed ? 'text-rose-600 dark:text-rose-400' : 'text-sky-700 dark:text-sky-400'}>
                  {gate.liveAllowed ? 'LIVE ARMED' : 'PAPER ONLY (LOCKED)'}
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Live trading unlocks only when all 3 gates below are true simultaneously. API keys must be stored in Render Dashboard &gt; alpha-genesis-env Environment Group.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={!botsState.ownerLiveSwitch && (!walletConnected || !secretsConfigured)}
            onClick={() =>
              onUpdateBotsState({
                ...botsState,
                ownerLiveSwitch: !botsState.ownerLiveSwitch,
              })
            }
            className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              !botsState.ownerLiveSwitch && (!walletConnected || !secretsConfigured)
                ? 'cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-500'
                : botsState.ownerLiveSwitch
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
            }`}
          >
            {botsState.ownerLiveSwitch ? 'Disable Owner Live Switch' : 'Owner Live Switch (Requires Gates 1 & 2)'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {gate.gates.map((g, i) => (
            <div
              key={g.id}
              className={`rounded-md border p-3 space-y-1 ${
                g.passed
                  ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/30'
                  : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/60'
              }`}
            >
              <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-slate-100">
                <span>
                  Gate {i + 1}: {g.label}
                </span>
                {g.passed ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Lock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">{g.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Owner Screen: Interactive Brokers OAuth & Paper Setup */}
      <InteractiveBrokersOwnerCard firebaseUser={firebaseUser} />

      {/* Unified Seven-Algo Regime & Netted Intent Workbench */}
      <UnifiedSevenAlgoPanel
        markets={markets}
        cryptoState={cryptoState}
        liveAllowed={gate.liveAllowed}
        onRecordError={onRecordError}
      />

      {/* Signal Bots (SMA-20 / SMA-50 / RSI-14) */}
      <section className="glass-panel rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Bot className="h-4 w-4 text-sky-700 dark:text-sky-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                SMA-20 / SMA-50 / RSI-14 Signal Bots (Paper Trade Default)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Uses the same Quantitative Signal model with per-bot caps and plain-language Bots AI explanations.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500 dark:text-slate-400">Target Coin:</span>
            <select
              value={scanSymbol}
              onChange={(e) => setScanSymbol(e.target.value as CryptoSymbol)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {ALL_COINS.map((sym) => (
                <option key={sym} value={sym}>
                  {sym}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          {botsState.signalBots.map((bot) => (
            <div key={bot.id} className="p-5 space-y-4 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">{bot.name}</div>
                  <div className="font-mono text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    {bot.profile} · Paper trade
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => updateSignalBot(bot.id, { enabled: !bot.enabled })}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    bot.enabled
                      ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  {bot.enabled ? 'On' : 'Off'}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Max Alloc %</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={bot.maxAllocationPct}
                    onChange={(e) =>
                      updateSignalBot(bot.id, { maxAllocationPct: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Stop-Loss %</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="50"
                    value={bot.stopLossPct}
                    onChange={(e) =>
                      updateSignalBot(bot.id, { stopLossPct: Math.max(0.5, Number(e.target.value) || 1) })
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Take-Profit %</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="100"
                    value={bot.takeProfitPct}
                    onChange={(e) =>
                      updateSignalBot(bot.id, { takeProfitPct: Math.max(0.5, Number(e.target.value) || 1) })
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">Allowed Coins</div>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_COINS.map((sym) => {
                    const active = bot.allowedCoins.includes(sym);
                    return (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => toggleAllowedCoin(bot, sym)}
                        className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-sky-600 bg-sky-50 text-sky-800 dark:border-sky-500 dark:bg-sky-950/60 dark:text-sky-300'
                            : 'border-slate-200 bg-white text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400'
                        }`}
                      >
                        {sym}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                disabled={runningBotId === bot.id}
                onClick={() => void handleRunBot(bot)}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-600 dark:hover:bg-sky-500"
              >
                <Play className="h-3.5 w-3.5" />
                {runningBotId === bot.id ? `Evaluating ${scanSymbol}...` : `Run Paper Trade Check (${scanSymbol})`}
              </button>

              {bot.lastExplanation && (
                <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700 space-y-1 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Bots AI Decision ({bot.lastRunAt}): {bot.lastDecision}
                  </div>
                  <p className="leading-relaxed">{bot.lastExplanation}</p>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="border-t border-slate-200 px-5 py-2.5 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={botStepUpConfirmed}
              onChange={(e) => setBotStepUpConfirmed(e.target.checked)}
            />
            Explicit step-up approval for bot trades above autonomous limit (${loadRiskPolicy().autoExecuteLimitUsd.toLocaleString('en-US')} USD)
          </label>
          {loadRiskPolicy().globalKillSwitchActive && (
            <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
              GLOBAL KILL SWITCH ACTIVE
            </span>
          )}
        </div>

        {botFeedback && (
          <div className="border-t border-slate-200 bg-sky-50/60 px-5 py-3 text-xs text-sky-950 dark:border-slate-800 dark:bg-sky-950/30 dark:text-sky-200">
            {botFeedback}
          </div>
        )}
      </section>

      {/* Arbitrage Scanner Bot */}
      <section className="glass-panel rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Cross-Exchange Arbitrage Scanner Bot (Paper Trade)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Compares live Coinbase, Kraken, and CoinGecko spot prices after two-leg fees. Live execution also requires funded accounts on both exchanges.
              {arbFetchedAt ? ` · Last scan: ${new Date(arbFetchedAt).toLocaleTimeString('en-US', { hour12: false })}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onUpdateBotsState({
                  ...botsState,
                  arbitrageBot: { ...botsState.arbitrageBot, enabled: !botsState.arbitrageBot.enabled },
                })
              }
              className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                botsState.arbitrageBot.enabled
                  ? 'bg-emerald-700 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              Scanner: {botsState.arbitrageBot.enabled ? 'On' : 'Off'}
            </button>
            <button
              type="button"
              onClick={() => void refreshArbitrage()}
              disabled={loadingArb}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingArb ? 'animate-spin' : ''}`} />
              Scan Venues
            </button>
          </div>
        </div>

        {/* Fee & Notional Controls */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3 text-xs dark:border-slate-800 dark:bg-slate-950/50">
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Notional ($)</label>
            <input
              type="number"
              min="50"
              value={botsState.arbitrageBot.tradeNotionalUsd}
              onChange={(e) =>
                onUpdateBotsState({
                  ...botsState,
                  arbitrageBot: { ...botsState.arbitrageBot, tradeNotionalUsd: Math.max(50, Number(e.target.value) || 100) },
                })
              }
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Buy Fee (bps)</label>
            <input
              type="number"
              min="0"
              value={botsState.arbitrageBot.buyLegFeeBps}
              onChange={(e) =>
                onUpdateBotsState({
                  ...botsState,
                  arbitrageBot: { ...botsState.arbitrageBot, buyLegFeeBps: Math.max(0, Number(e.target.value) || 0) },
                })
              }
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Sell Fee (bps)</label>
            <input
              type="number"
              min="0"
              value={botsState.arbitrageBot.sellLegFeeBps}
              onChange={(e) =>
                onUpdateBotsState({
                  ...botsState,
                  arbitrageBot: { ...botsState.arbitrageBot, sellLegFeeBps: Math.max(0, Number(e.target.value) || 0) },
                })
              }
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Min Net Profit ($)</label>
            <input
              type="number"
              min="0"
              step="0.5"
              value={botsState.arbitrageBot.minNetProfitUsd}
              onChange={(e) =>
                onUpdateBotsState({
                  ...botsState,
                  arbitrageBot: { ...botsState.arbitrageBot, minNetProfitUsd: Math.max(0, Number(e.target.value) || 0) },
                })
              }
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <ArbitrageAuditView
          variant="table"
          rows={arbRows}
          fetchedAt={arbFetchedAt}
          botConfig={botsState.arbitrageBot}
          selectedSymbol={auditSymbol}
          onSelectSymbol={setAuditSymbol}
          onPaperTradeRow={handlePaperArbitrage}
          loading={loadingArb}
        />

        {/* Dedicated Arbitrage Audit Tool (Exchange-pair gap, 2-leg fee breakdown, Paper Net P&L + Disclosure) */}
        <div className="border-t border-slate-200/70 p-5 dark:border-slate-800/80">
          <ArbitrageAuditTool
            rows={arbRows}
            fetchedAt={arbFetchedAt}
            loading={loadingArb}
            config={botsState.arbitrageBot}
            selectedSymbol={auditSymbol}
            onSelectSymbol={setAuditSymbol}
            onChangeConfig={(nextArbCfg) =>
              onUpdateBotsState({
                ...botsState,
                arbitrageBot: nextArbCfg,
              })
            }
            onRefresh={() => void refreshArbitrage()}
          />
        </div>
      </section>

      {/* Bot Trade History */}
      <section className="glass-panel rounded-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Bot Activity &amp; Paper Trade History ({botsState.tradeHistory.length})
          </h3>
          {botsState.tradeHistory.length > 0 && (
            <button
              type="button"
              onClick={() => onUpdateBotsState({ ...botsState, tradeHistory: [] })}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            >
              Clear History
            </button>
          )}
        </div>

        {botsState.tradeHistory.length === 0 ? (
          <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
            No bot trades executed yet. Enable a bot above and click Run Paper Trade Check.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {botsState.tradeHistory.map((tx) => (
              <div key={tx.id} className="px-5 py-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                    <span className="font-mono text-sky-700 dark:text-sky-400">[{tx.mode}]</span>
                    <span>{tx.botName}</span>
                    <span>·</span>
                    <span className="font-mono">
                      {tx.side} {tx.quantity} {tx.symbol} @ ${tx.priceUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {tx.timestamp}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">{tx.reason}</p>
                {tx.kind === 'Arbitrage' && typeof tx.netAfterFeeUsd === 'number' && (
                  <ArbitrageAuditView
                    variant="compact"
                    symbol={tx.symbol}
                    buyVenueLabel="Buy Venue"
                    buyPrice={tx.priceUsd}
                    sellVenueLabel="Sell Venue"
                    sellPrice={
                      tx.grossGapPct !== undefined
                        ? Number((tx.priceUsd * (1 + tx.grossGapPct / 100)).toFixed(4))
                        : tx.priceUsd
                    }
                    notionalUsd={Math.max(50, Number((tx.quantity * tx.priceUsd).toFixed(2)))}
                    buyLegFeeBps={botsState.arbitrageBot.buyLegFeeBps}
                    sellLegFeeBps={botsState.arbitrageBot.sellLegFeeBps}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <ArbitrageRiskDisclosureFooter fetchedAt={arbFetchedAt} />
    </div>
  );
};
