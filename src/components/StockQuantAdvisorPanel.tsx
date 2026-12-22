import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Brain,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  executeStockPaperTrade,
  type StockQuoteItem,
  type StocksPaperState,
} from '../engine/stocksPaperEngine';
import {
  planAlgoPaperRebalance,
  type PlannedAlgoOrder,
  type QuantAction,
  type QuantRiskProfile,
  type StockQuantAnalysis,
} from '../engine/stockQuantEngine';
import { postAiJson } from '../services/aiChatClient';
import { fetchJson } from '../services/fetchJson';
import {
  evaluateTradeGuardrails,
  loadRiskPolicy,
} from '../engine/tradeGuardrails';

interface StockQuantAdvisorPanelProps {
  quotes: StockQuoteItem[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  paperState: StocksPaperState;
  onUpdatePaperState: (next: StocksPaperState) => void;
  onRecordError?: (source: string, message: string) => void;
}

const ACTION_BADGE_STYLES: Record<QuantAction, string> = {
  'STRONG BUY':
    'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  BUY: 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300',
  HOLD: 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300',
  SELL: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  'STRONG SELL':
    'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300',
};

const QUICK_PROMPTS = [
  'Which equity has the best risk-adjusted momentum right now, and what is its bear case?',
  'Review my current paper portfolio concentration, cash reserve, and ATR stop-losses.',
  'Compare the 7 algorithm votes and 3-month backtest stats for the focus stock.',
];

export const StockQuantAdvisorPanel: React.FC<StockQuantAdvisorPanelProps> = ({
  quotes,
  selectedSymbol,
  onSelectSymbol,
  paperState,
  onUpdatePaperState,
  onRecordError,
}) => {
  const [analyses, setAnalyses] = useState<StockQuantAnalysis[]>([]);
  const [scanFetchedAt, setScanFetchedAt] = useState<string | null>(null);
  const [loadingScan, setLoadingScan] = useState<boolean>(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [riskProfile, setRiskProfile] = useState<QuantRiskProfile>('moderate');
  const [aiStepUpConfirmed, setAiStepUpConfirmed] = useState<boolean>(false);
  const [executionReport, setExecutionReport] = useState<{
    ok: boolean;
    title: string;
    details: string[];
  } | null>(null);

  const [question, setQuestion] = useState<string>('');
  const [aiThread, setAiThread] = useState<
    Array<{ id: string; role: 'user' | 'model'; text: string; timestamp: string; focusSymbol: string }>
  >([]);
  const [loadingAi, setLoadingAi] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  const onRecordErrorRef = useRef(onRecordError);
  onRecordErrorRef.current = onRecordError;

  const loadQuantScan = useCallback(
    async (force = false) => {
      setLoadingScan(true);
      setScanError(null);
      try {
        const json = await fetchJson<{
          ok?: boolean;
          fetchedAt?: string;
          analyses?: StockQuantAnalysis[];
          error?: string;
        }>(`/api/stocks/quant-scan${force ? '?force=1' : ''}`);
        if (!json.ok || !Array.isArray(json.analyses)) {
          const msg = json.error || 'Failed to compute 7-algorithm equity quant scan.';
          setScanError(msg);
          onRecordErrorRef.current?.('StockQuantScan', msg);
          return;
        }
        setAnalyses(json.analyses);
        setScanFetchedAt(json.fetchedAt || new Date().toISOString());
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error loading stock quant scan.';
        setScanError(msg);
        onRecordErrorRef.current?.('StockQuantScan', msg);
      } finally {
        setLoadingScan(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadQuantScan(false);
  }, [loadQuantScan]);

  const quotePriceMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const q of quotes) {
      if (q.kind === 'equity' && q.price !== null && q.price > 0) {
        map.set(q.symbol, q.price);
      }
    }
    return map;
  }, [quotes]);

  // Overlay fresher live prices onto quant rows if /api/stocks/quotes refreshed more recently
  const syncedAnalyses = useMemo(() => {
    return analyses.map((item) => {
      const livePx = quotePriceMap.get(item.symbol);
      if (livePx && Math.abs(livePx - item.price) > 0.005) {
        return {
          ...item,
          price: Number(livePx.toFixed(2)),
        };
      }
      return item;
    });
  }, [analyses, quotePriceMap]);

  const activeFocus = useMemo(() => {
    if (syncedAnalyses.length === 0) return null;
    return (
      syncedAnalyses.find((a) => a.symbol === selectedSymbol) ||
      syncedAnalyses[0]
    );
  }, [syncedAnalyses, selectedSymbol]);

  const plannedOrders: PlannedAlgoOrder[] = useMemo(() => {
    if (syncedAnalyses.length === 0) return [];
    return planAlgoPaperRebalance({
      analyses: syncedAnalyses,
      paperCashUsd: paperState.paperCashUsd,
      holdings: paperState.holdings,
      riskProfile,
    });
  }, [syncedAnalyses, paperState.paperCashUsd, paperState.holdings, riskProfile]);

  const portfolioEquityUsd = useMemo(() => {
    const priceBySym = new Map(syncedAnalyses.map((a) => [a.symbol, a.price]));
    const holdingsVal = Object.entries(paperState.holdings).reduce((sum, [sym, pos]) => {
      const px = quotePriceMap.get(sym) ?? priceBySym.get(sym) ?? pos.avgCost;
      return sum + pos.shares * px;
    }, 0);
    return Number((paperState.paperCashUsd + holdingsVal).toFixed(2));
  }, [syncedAnalyses, quotePriceMap, paperState.paperCashUsd, paperState.holdings]);

  const handleQuickPaperTrade = (analysis: StockQuantAnalysis, side: 'BUY' | 'SELL') => {
    if (analysis.price <= 0) return;

    if (side === 'BUY') {
      const maxDollar = portfolioEquityUsd * (analysis.suggestedMaxWeightPct / 100) * 0.5;
      const capSpend = Math.min(maxDollar, Math.max(0, paperState.paperCashUsd * 0.8));
      const shares = Number((capSpend / analysis.price).toFixed(2));
      if (shares <= 0.01) {
        setExecutionReport({
          ok: false,
          title: `Cannot Paper Buy ${analysis.symbol}`,
          details: ['Insufficient available paper cash after risk sizing cap.'],
        });
        return;
      }
      const res = executeStockPaperTrade(paperState, {
        symbol: analysis.symbol,
        side: 'BUY',
        shares,
        price: analysis.price,
        feeUsd: 0,
        source: `AI Quant ${analysis.action} (Paper)`,
      });
      if (!res.ok) {
        setExecutionReport({ ok: false, title: `Paper Buy Rejected (${analysis.symbol})`, details: [res.message] });
        return;
      }
      onUpdatePaperState(res.next);
      setExecutionReport({
        ok: true,
        title: `Executed Risk-Sized Paper Buy: ${analysis.symbol}`,
        details: [
          res.message,
          `Quant Stop-Loss: $${analysis.suggestedStopLoss.toFixed(2)} · 2.0R Target: $${analysis.suggestedTakeProfit.toFixed(2)}`,
        ],
      });
    } else {
      const existing = paperState.holdings[analysis.symbol];
      if (!existing || existing.shares <= 0) {
        setExecutionReport({
          ok: false,
          title: `No Paper ${analysis.symbol} Position`,
          details: [`You currently hold 0 paper shares of ${analysis.symbol}.`],
        });
        return;
      }
      const res = executeStockPaperTrade(paperState, {
        symbol: analysis.symbol,
        side: 'SELL',
        shares: existing.shares,
        price: analysis.price,
        feeUsd: 0,
        source: `AI Quant Exit (Paper)`,
      });
      if (!res.ok) {
        setExecutionReport({ ok: false, title: `Paper Sell Rejected (${analysis.symbol})`, details: [res.message] });
        return;
      }
      onUpdatePaperState(res.next);
      setExecutionReport({
        ok: true,
        title: `Closed Paper Position: ${analysis.symbol}`,
        details: [res.message],
      });
    }
  };

  const handleRunAlgoPaperCycle = () => {
    if (plannedOrders.length === 0) {
      setExecutionReport({
        ok: true,
        title: 'Algo Cycle Check: Hold Cash / No Orders Triggered',
        details: [
          `No holdings crossed ATR stop/take-profit thresholds and no new entries met the ${riskProfile} conviction score & reserve rules.`,
        ],
      });
      return;
    }

    const policy = loadRiskPolicy();
    let working = paperState;
    const logs: string[] = [];
    for (const order of plannedOrders) {
      const pos = working.holdings[order.symbol];
      const eq =
        working.paperCashUsd +
        Object.entries(working.holdings).reduce(
          (acc, [s, p]) => acc + p.shares * (quotePriceMap.get(s) ?? p.avgCost),
          0
        );
      const q = quotes.find((item) => item.symbol === order.symbol);
      const verdict = evaluateTradeGuardrails(
        {
          orderId: `ai-${order.symbol}-${Date.now()}`,
          symbol: order.symbol,
          side: order.side,
          quantity: order.shares,
          estimatedPriceUsd: order.price,
          source: 'AI_COPILOT',
          userExplicitlyConfirmed: aiStepUpConfirmed,
          isMarketOpen: q?.marketState ? q.marketState === 'REGULAR' : true,
        },
        {
          totalEquityUsd: eq,
          settledBuyingPowerUsd: working.paperCashUsd,
          realizedPnlTodayUsd: 0,
          currentSymbolExposureUsd: pos ? pos.shares * order.price : 0,
          kycVerified: true,
          isDemoEnvironment: true,
        },
        policy
      );

      if (!verdict.approved) {
        logs.push(`Guardrail Blocked ${order.side} ${order.symbol}: ${verdict.reasons.join(' ')}`);
        continue;
      }

      const res = executeStockPaperTrade(working, {
        symbol: order.symbol,
        side: order.side,
        shares: order.shares,
        price: order.price,
        feeUsd: 0,
        source: `AI Quant Algo (${riskProfile} Paper)`,
      });
      if (res.ok) {
        working = res.next;
        logs.push(`${order.side} ${order.shares} ${order.symbol} @ $${order.price.toFixed(2)} ($${order.estimatedTotalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}) — ${order.reason}`);
      } else {
        logs.push(`Skipped ${order.side} ${order.symbol}: ${res.message}`);
      }
    }

    onUpdatePaperState(working);
    const anyExecuted = logs.some((l) => !l.startsWith('Guardrail Blocked') && !l.startsWith('Skipped'));
    setExecutionReport({
      ok: anyExecuted,
      title: `Completed 1 Algo Paper Rebalance Cycle (${logs.length} order${logs.length === 1 ? '' : 's'})`,
      details: logs,
    });
  };

  const askAlphaAiStrategist = async (customQuestion?: string) => {
    if (syncedAnalyses.length === 0 || loadingAi) return;
    const focusSym = activeFocus?.symbol || selectedSymbol;
    const promptText =
      (customQuestion ?? question).trim() ||
      `Rank the strongest risk-adjusted opportunities right now for a ${riskProfile} paper portfolio, and explain ${focusSym}.`;

    setLoadingAi(true);
    setAiError(null);

    const userTurn = {
      id: `stk-usr-${Date.now()}`,
      role: 'user' as const,
      text: promptText,
      timestamp: new Date().toISOString(),
      focusSymbol: focusSym,
    };
    const priorHistory = aiThread.slice(-16).map((t) => ({ role: t.role, text: t.text }));
    setAiThread((prev) => [...prev, userTurn]);
    setQuestion('');

    try {
      const json = await postAiJson<{
        ok?: boolean;
        text?: string;
        generatedAt?: string;
        focusSymbol?: string;
        error?: string;
      }>('/api/stocks/ai-advisor', {
        symbol: focusSym,
        riskProfile,
        question: promptText,
        history: priorHistory,
        analyses: syncedAnalyses.map((a) => ({
          symbol: a.symbol,
          price: a.price,
          changePct: a.changePct,
          compositeScore: a.compositeScore,
          action: a.action,
          regime: a.regime,
          confidencePct: a.confidencePct,
          suggestedStopLoss: a.suggestedStopLoss,
          suggestedTakeProfit: a.suggestedTakeProfit,
          suggestedMaxWeightPct: a.suggestedMaxWeightPct,
          metrics: a.metrics,
          backtest3m: a.backtest3m,
          signals: a.signals,
        })),
        paperPortfolio: {
          paperCashUsd: paperState.paperCashUsd,
          totalPaperEquityUsd: portfolioEquityUsd,
          holdings: paperState.holdings,
          plannedOrders,
        },
      });
      if (!json.ok || !json.text) {
        const msg = json.error || 'Unable to generate AI strategist insight.';
        setAiError(msg);
        onRecordError?.('StockAiAdvisor', msg);
        return;
      }
      setAiThread((prev) => [
        ...prev,
        {
          id: `stk-mdl-${Date.now()}`,
          role: 'model',
          text: json.text!,
          timestamp: json.generatedAt || new Date().toISOString(),
          focusSymbol: json.focusSymbol || focusSym,
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error calling stock AI advisor.';
      setAiError(msg);
      onRecordError?.('StockAiAdvisor', msg);
    } finally {
      setLoadingAi(false);
    }
  };

  const toggleVoiceStrategist = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setAiError('Microphone recording is not supported in this browser.');
      return;
    }
    setAiError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        audioChunksRef.current = [];
        if (blob.size < 300) {
          setAiError('Recording was too short. Tap Mic, speak clearly, then tap Stop.');
          return;
        }
        setIsTranscribing(true);
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const s = typeof reader.result === 'string' ? reader.result : '';
              const idx = s.indexOf(',');
              resolve(idx >= 0 ? s.slice(idx + 1) : s);
            };
            reader.onerror = () => reject(new Error('Failed to read audio recording.'));
            reader.readAsDataURL(blob);
          });
          const json = await postAiJson<{ ok?: boolean; transcript?: string; error?: string }>(
            '/api/ai/transcribe',
            { audioBase64: base64, mimeType }
          );
          if (!json.ok || !json.transcript) {
            setAiError(json.error || 'Could not transcribe voice input.');
            return;
          }
          await askAlphaAiStrategist(json.transcript);
        } catch (err) {
          setAiError(err instanceof Error ? err.message : 'Voice transcription failed.');
        } finally {
          setIsTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch (err) {
      setAiError(err instanceof Error ? `Microphone error: ${err.message}` : 'Unable to access microphone.');
    }
  };

  const toggleSpeakTurn = async (turnId: string, text: string) => {
    if (speakingTurnId === turnId) {
      audioPlayerRef.current?.pause(); if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      audioPlayerRef.current = null;
      setSpeakingTurnId(null);
      return;
    }
    audioPlayerRef.current?.pause(); if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setSpeakingTurnId(turnId);
    try {
      const json = await postAiJson<{ ok?: boolean; audioBase64?: string; mimeType?: string; error?: string }>(
        '/api/ai/speak',
        { text, voiceName: 'Kore' }
      );
      if (!json.ok || !json.audioBase64) {
        if ('speechSynthesis' in window) {
          const u = new SpeechSynthesisUtterance(text);
          u.onend = () => setSpeakingTurnId(null);
          u.onerror = () => setSpeakingTurnId(null);
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(u);
          return;
        }
        setSpeakingTurnId(null);
        setAiError(json.error || 'Unable to generate voice reply.');
        return;
      }
      const audio = new Audio(`data:${json.mimeType || 'audio/wav'};base64,${json.audioBase64}`);
      audioPlayerRef.current = audio;
      audio.onended = () => setSpeakingTurnId(null);
      audio.onerror = () => setSpeakingTurnId(null);
      await audio.play();
    } catch (err) {
      if ('speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(text);
        u.onend = () => setSpeakingTurnId(null);
        u.onerror = () => setSpeakingTurnId(null);
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(u);
        return;
      }
      setSpeakingTurnId(null);
      setAiError(err instanceof Error ? err.message : 'Voice playback failed.');
    }
  };

  return (
    <section className="glass-panel rounded-xl p-5 space-y-5">
      {/* Header & Regulatory / Risk Honesty Banner */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200/70 pb-4 dark:border-slate-800/80">
        <div>
          <div className="flex items-center gap-2">
            <Brain className="h-5 w-5 text-sky-600 dark:text-sky-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              AI Quantitative Equity Strategist &amp; 7-Algorithm Paper Copilot
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Live 3-month Yahoo Finance OHLCV analytics (EMA/SMA Trend, MACD Slope, Wilder RSI-14, ROC Momentum, Bollinger %B, 3M Sharpe/Drawdown, ATR Volatility Sizing) + Alpha AI Brain (open model) research across the Seven Algorithms.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-900">
            {(['conservative', 'moderate', 'aggressive'] as QuantRiskProfile[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setRiskProfile(mode)}
                className={`rounded-md px-2.5 py-1 font-medium capitalize transition ${
                  riskProfile === mode
                    ? 'bg-slate-900 text-white dark:bg-sky-600'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void loadQuantScan(true)}
            disabled={loadingScan}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingScan ? 'animate-spin' : ''}`} />
            Rescan 7 Algos
          </button>
        </div>
      </div>

      <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <div>
          <span className="font-semibold">Not a Licensed Stockbroker &amp; No Profit Guarantee:</span> AI and quantitative algorithms cannot hold a FINRA/SEC brokerage license and cannot guarantee profit or eliminate market loss. All orders below execute strictly in{' '}
          <span className="font-semibold">Paper Simulation Mode</span> using risk-capped ATR stop-loss discipline.
        </div>
      </div>

      {scanError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          {scanError}
        </div>
      )}

      {/* Ranked 7-Equity Quant Scanner */}
      <div className="overflow-x-auto rounded-lg border border-slate-200/80 dark:border-slate-800">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200/80 bg-slate-50/80 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
            <tr>
              <th className="px-3.5 py-2.5 font-medium">Equity</th>
              <th className="px-3 py-2.5 font-medium text-right">Live Price</th>
              <th className="px-3 py-2.5 font-medium text-center">Score</th>
              <th className="px-3 py-2.5 font-medium">Signal &amp; Regime</th>
              <th className="px-3 py-2.5 font-medium text-right">RSI / Sharpe</th>
              <th className="px-3 py-2.5 font-medium text-right">3M Walk-Fwd</th>
              <th className="px-3 py-2.5 font-medium text-right">ATR Stop / 2R Target</th>
              <th className="px-3.5 py-2.5 font-medium text-right">Paper Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
            {loadingScan && syncedAnalyses.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Running 7-algorithm scan &amp; 3-month walk-forward backtests on live Yahoo Finance bars...
                  </span>
                </td>
              </tr>
            ) : (
              syncedAnalyses.map((item) => {
                const selected = item.symbol === activeFocus?.symbol;
                const holdsShares = paperState.holdings[item.symbol]?.shares ?? 0;
                return (
                  <tr
                    key={item.symbol}
                    onClick={() => onSelectSymbol(item.symbol)}
                    className={`cursor-pointer transition ${
                      selected
                        ? 'bg-sky-50/70 dark:bg-sky-950/25'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/35'
                    }`}
                  >
                    <td className="px-3.5 py-2.5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.symbol}
                        {holdsShares > 0 && (
                          <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {holdsShares} sh
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        ${item.price.toFixed(2)}
                      </div>
                      <div
                        className={`text-[11px] ${
                          item.changePct >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {item.changePct >= 0 ? '+' : ''}
                        {item.changePct.toFixed(2)}%
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold tabular-nums">
                      <span
                        className={
                          item.compositeScore >= 20
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : item.compositeScore <= -20
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-700 dark:text-slate-300'
                        }
                      >
                        {item.compositeScore > 0 ? '+' : ''}
                        {item.compositeScore.toFixed(0)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${ACTION_BADGE_STYLES[item.action]}`}
                      >
                        {item.action}
                      </span>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {item.regime} · {item.confidencePct}% conf
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      <div>RSI {item.metrics.rsi14.toFixed(1)}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Sh {item.metrics.sharpe3m.toFixed(2)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      <div
                        className={
                          item.backtest3m.netReturnPct >= 0
                            ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                            : 'text-rose-600 dark:text-rose-400 font-semibold'
                        }
                      >
                        {item.backtest3m.netReturnPct >= 0 ? '+' : ''}
                        {item.backtest3m.netReturnPct.toFixed(1)}%
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {item.backtest3m.winRatePct.toFixed(0)}% win ({item.backtest3m.tradeCount}t)
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums">
                      <div className="text-rose-600 dark:text-rose-400">
                        SL ${item.suggestedStopLoss.toFixed(2)}
                      </div>
                      <div className="text-emerald-700 dark:text-emerald-400">
                        TP ${item.suggestedTakeProfit.toFixed(2)}
                      </div>
                    </td>
                    <td
                      className="px-3.5 py-2.5 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleQuickPaperTrade(item, 'BUY')}
                          className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                        >
                          Paper Buy
                        </button>
                        {holdsShares > 0 && (
                          <button
                            type="button"
                            onClick={() => handleQuickPaperTrade(item, 'SELL')}
                            className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
                          >
                            Close
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Middle Grid: Focus Stock 7-Algorithm Breakdown + Algo Paper Rebalance Runner */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: 7-Algorithm Breakdown & 3M Walk-Forward Backtest */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200/80 bg-white/60 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950/40">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {activeFocus ? `${activeFocus.symbol} · 7-Algorithm Breakdown` : '7-Algorithm Breakdown'}
              </h3>
            </div>
            {scanFetchedAt && (
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Scan {new Date(scanFetchedAt).toLocaleTimeString('en-US', { hour12: false })}
              </span>
            )}
          </div>

          {activeFocus ? (
            <>
              <div className="space-y-1.5">
                {activeFocus.signals.map((sig) => (
                  <div
                    key={sig.algorithm}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-white px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900/70"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {sig.algorithm}{' '}
                        <span className="font-mono text-[10px] text-slate-400">({sig.weightPct}%)</span>
                      </div>
                      <div className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {sig.reading}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                        sig.vote === 'Bullish'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : sig.vote === 'Bearish'
                            ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {sig.vote === 'Bullish' ? (
                        <TrendingUp className="h-3 w-3" />
                      ) : sig.vote === 'Bearish' ? (
                        <TrendingDown className="h-3 w-3" />
                      ) : null}
                      {sig.score > 0 ? `+${sig.score}` : sig.score}
                    </span>
                  </div>
                ))}
              </div>

              <div className="rounded-lg border border-slate-200/80 bg-slate-50/80 p-3 text-xs space-y-1.5 dark:border-slate-800 dark:bg-slate-900/60">
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-900 dark:text-slate-100">
                  <span>3-Month Walk-Forward Backtest (Past Data Only)</span>
                  <span className="font-mono">
                    Max Weight Cap: {activeFocus.suggestedMaxWeightPct.toFixed(1)}%
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px] tabular-nums">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Algo Net</div>
                    <div
                      className={
                        activeFocus.backtest3m.netReturnPct >= 0
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-rose-600 dark:text-rose-400 font-semibold'
                      }
                    >
                      {activeFocus.backtest3m.netReturnPct >= 0 ? '+' : ''}
                      {activeFocus.backtest3m.netReturnPct.toFixed(2)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Buy &amp; Hold</div>
                    <div className="text-slate-800 dark:text-slate-200 font-semibold">
                      {activeFocus.backtest3m.buyAndHoldReturnPct >= 0 ? '+' : ''}
                      {activeFocus.backtest3m.buyAndHoldReturnPct.toFixed(2)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Profit Factor</div>
                    <div className="text-slate-800 dark:text-slate-200 font-semibold">
                      {activeFocus.backtest3m.profitFactor.toFixed(2)}x
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Max Drawdown</div>
                    <div className="text-rose-600 dark:text-rose-400 font-semibold">
                      -{activeFocus.backtest3m.maxDrawdownPct.toFixed(2)}%
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {activeFocus.backtest3m.disclaimer}
                </p>
              </div>
            </>
          ) : (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Select an equity row to inspect its 7-algorithm readings.
            </div>
          )}
        </div>

        {/* Right: Algo Paper Portfolio Planner + One-Click Cycle Execution */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200/80 bg-white/60 p-4 flex flex-col justify-between space-y-4 dark:border-slate-800 dark:bg-slate-950/40">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Algo Paper Execution Plan ({riskProfile})
                </h3>
              </div>
              <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                Paper Cash ${paperState.paperCashUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })} / Eq $
                {portfolioEquityUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400">
              Scans existing positions for ATR stop-loss exits, 2.0R take-profit trims, or bearish flips, then proposes volatility-sized top entries while enforcing minimum cash reserve ({riskProfile === 'conservative' ? '35%' : riskProfile === 'moderate' ? '20%' : '10%'}).
            </p>

            {plannedOrders.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-4 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-400">
                No automated paper orders qualify right now under the <span className="font-semibold">{riskProfile}</span> conviction and cash-reserve rules. Preserving capital in cash when conviction is weak is part of quantitative risk control.
              </div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {plannedOrders.map((order, idx) => (
                  <div
                    key={`${order.symbol}-${order.side}-${idx}`}
                    className="rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/70"
                  >
                    <div className="flex items-center justify-between font-mono font-semibold">
                      <span
                        className={
                          order.side === 'BUY'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }
                      >
                        PAPER {order.side} · {order.shares} {order.symbol} @ ${order.price.toFixed(2)}
                      </span>
                      <span className="text-slate-800 dark:text-slate-200">
                        ${order.estimatedTotalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                      {order.reason}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {executionReport && (
              <div
                className={`rounded-lg border px-3 py-2.5 text-xs space-y-1 ${
                  executionReport.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200'
                    : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{executionReport.title}</span>
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                  {executionReport.details.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <label className="flex items-start gap-2 rounded-md border border-slate-200/80 bg-white/70 px-3 py-2 text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={aiStepUpConfirmed}
              onChange={(e) => setAiStepUpConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              Explicit step-up approval for AI Copilot trades above autonomous limit (${loadRiskPolicy().autoExecuteLimitUsd.toLocaleString('en-US')} USD).
            </span>
          </label>

          <button
            type="button"
            onClick={handleRunAlgoPaperCycle}
            disabled={syncedAnalyses.length === 0}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-sky-600 dark:hover:bg-sky-500"
          >
            <Play className="h-3.5 w-3.5" />
            Execute 1 Algo Paper Cycle ({plannedOrders.length} Planned Order{plannedOrders.length === 1 ? '' : 's'})
          </button>
        </div>
      </div>

      {/* Bottom: Conversational Alpha AI Brain Quant Strategist */}
      <div className="rounded-xl border border-slate-200/80 bg-white/60 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950/40">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Talk With Alpha AI Brain Quant Strategist
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Focus: <span className="font-mono font-semibold">{activeFocus?.symbol || selectedSymbol}</span> · Memory: {aiThread.length} turns
            </span>
            {aiThread.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  audioPlayerRef.current?.pause(); if ('speechSynthesis' in window) window.speechSynthesis.cancel();
                  setSpeakingTurnId(null);
                  setAiThread([]);
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {QUICK_PROMPTS.map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={loadingAi || isTranscribing || syncedAnalyses.length === 0}
              onClick={() => void askAlphaAiStrategist(preset)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {preset}
            </button>
          ))}
        </div>

        {aiThread.length > 0 && (
          <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200/80 bg-slate-50/70 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-950/60">
            {aiThread.map((turn) => (
              <div key={turn.id} className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-xl px-3.5 py-2 text-xs leading-relaxed space-y-1 ${
                    turn.role === 'user'
                      ? 'bg-slate-900 text-white dark:bg-sky-600'
                      : 'border border-sky-200/80 bg-white text-slate-800 dark:border-sky-900/60 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 text-[10px] opacity-75">
                    <span className="font-semibold">
                      {turn.role === 'user' ? 'You' : `Quant Strategist (${turn.focusSymbol})`}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono">
                        {new Date(turn.timestamp).toLocaleTimeString('en-US', { hour12: false })}
                      </span>
                      {turn.role === 'model' && (
                        <button
                          type="button"
                          onClick={() => void toggleSpeakTurn(turn.id, turn.text)}
                          className="inline-flex items-center gap-1 rounded px-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {speakingTurnId === turn.id ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                          {speakingTurnId === turn.id ? 'Stop' : 'Listen'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="whitespace-pre-wrap">{turn.text}</div>
                </div>
              </div>
            ))}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askAlphaAiStrategist();
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <button
            type="button"
            onClick={() => void toggleVoiceStrategist()}
            disabled={loadingAi || isTranscribing || syncedAnalyses.length === 0}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              isRecording
                ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            {isRecording ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            {isRecording ? 'Stop & Send' : isTranscribing ? 'Listening...' : 'Speak'}
          </button>
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={`Talk or ask follow-up questions about ${activeFocus?.symbol || selectedSymbol}, sizing, stops, or risks...`}
            className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={loadingAi || isTranscribing || syncedAnalyses.length === 0}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-60"
          >
            {loadingAi ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            {loadingAi ? 'Thinking...' : 'Send'}
          </button>
        </form>

        {aiError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            {aiError}
          </div>
        )}
      </div>
    </section>
  );
};
