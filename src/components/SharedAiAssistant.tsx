import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Mic,
  MicOff,
  Scale,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  ARBITRAGE_VENUE_LABELS,
  ArbitrageBotConfig,
  ArbitrageScanRow,
  SelectedExchangeArbitrageAudit,
} from '../engine/tradingBotsEngine';
import type { BrainActionReceipt, BrainPlannedAction } from '../engine/aiBrainActions';
import { ArbitrageAuditTool } from './ArbitrageAuditTool';
import { postAiJson, sendAiChat } from '../services/aiChatClient';
import { fetchJson } from '../services/fetchJson';

export { sendAiChat };

export type AiModuleId =
  | 'portfolio'
  | 'markets'
  | 'signals'
  | 'bots'
  | 'interledger_zone'
  | 'stocks'
  | 'agw_wrap'
  | 'cash_out_invest'
  | 'diagnostics'
  | 'ops_doctor';

export type VoicePersona = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

interface ChatTurn {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  module: string;
  viaVoice?: boolean;
  actions?: BrainActionReceipt[];
}

interface SharedAiAssistantProps {
  module: AiModuleId;
  moduleTitle: string;
  contextSnapshot: Record<string, unknown>;
  arbitrageConfig?: ArbitrageBotConfig;
  latestDoctorReport?: string | null;
  onDismissDoctorReport?: () => void;
  onExecuteBrainActions?: (actions: BrainPlannedAction[]) => Promise<BrainActionReceipt[]>;
  onRecordError?: (source: string, message: string) => void;
}

const CHAT_STORAGE_KEY = 'alpha_genesis_ai_brain_chat_v1';

const DEFAULT_ARB_CONFIG: ArbitrageBotConfig = {
  enabled: false,
  tradeNotionalUsd: 1000,
  buyLegFeeBps: 40,
  sellLegFeeBps: 40,
  minNetProfitUsd: 2.5,
};

const MODULE_PRESETS: Record<AiModuleId, Array<{ label: string; prompt: string }>> = {
  portfolio: [
    {
      label: 'Explain Holdings & Risks',
      prompt:
        'Summarize my current demo portfolio concentration, cash ratio, and AGW pricing caveats in plain English.',
    },
    {
      label: 'Check Real vs Demo State',
      prompt: 'Point out which balances and prices in this view are live versus simulated.',
    },
  ],
  markets: [
    {
      label: 'Market Overview',
      prompt: 'Summarize the 24h winners, losers, and volatility across these 7 crypto markets.',
    },
    {
      label: 'Explain AGW Pricing',
      prompt:
        'Explain why AGW matches ETH right now and what needs to happen before it has independent market pricing.',
    },
  ],
  signals: [
    {
      label: 'Explain Current Signal',
      prompt:
        'Explain the SMA-20, SMA-50, and RSI-14 signal setup and stop-loss placement in plain language.',
    },
    {
      label: 'Position Sizing Check',
      prompt: 'Review the suggested position size relative to the current cash balance.',
    },
  ],
  bots: [
    {
      label: 'Audit Bot Risks',
      prompt:
        'Explain why the signal bots and arbitrage scanner behave the way they do right now, including fee drag on arbitrage.',
    },
    {
      label: 'Live Gate Checklist',
      prompt:
        'Summarize which of the 3 live-trading locks are still closed and why Paper mode protects the user.',
    },
  ],
  interledger_zone: [
    {
      label: 'Explain Order & Cash-Out',
      prompt:
        'Explain how the Interledger Trading Zone paper order ticket and simulated fiat cash-out work.',
    },
    {
      label: 'Summarize Bridge Layers',
      prompt:
        'Explain the difference between the Substrate pallet, ILP router, and EVM wrapper in plain language.',
    },
  ],
  stocks: [
    {
      label: 'Index & Mover Recap',
      prompt:
        'Summarize how the major stock indices and tracked equities are moving right now using only the live quotes.',
    },
    {
      label: 'Paper Holdings Check',
      prompt: 'Review my paper stock positions and cash balance, noting this module is paper-only.',
    },
  ],
  agw_wrap: [
    {
      label: 'Verify Vault Math',
      prompt:
        'Check the locked BTC + ETH collateral math and explain the implied value of 1 AGW.',
    },
    {
      label: 'Unverified Reserves Check',
      prompt: 'Explain why AGW stays labeled Unverified until real custody reserves exist on-chain.',
    },
  ],
  cash_out_invest: [
    {
      label: 'Explain Convert, Invest & Fees',
      prompt:
        'Explain the Convert (0.60% exchange fee), Invest, and Bank Cash-Out steps, why AGW is refused, and why Paper mode stays active until live gates are met.',
    },
    {
      label: 'Live Money Gate Check',
      prompt: 'List what real accounts and Secrets are still required before live execution unlocks.',
    },
  ],
  diagnostics: [
    {
      label: 'Explain App Health',
      prompt: 'Summarize which feeds are live, whether a wallet is connected, and any logged errors.',
    },
  ],
  ops_doctor: [
    {
      label: 'Summarize App Doctor Findings',
      prompt:
        'Explain the latest App Doctor checks, auto-fixes, duplicate scan status, and anything waiting for owner approval in plain language.',
    },
    {
      label: 'Verify Safety Rules',
      prompt:
        'Confirm that App Doctor has not touched trades, live-trading locks, wallets, or user data.',
    },
  ],
};

function loadSavedHistory(): ChatTurn[] {
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (t): t is ChatTurn =>
          Boolean(t) &&
          typeof t.id === 'string' &&
          (t.role === 'user' || t.role === 'model') &&
          typeof t.text === 'string'
      )
      .slice(-30);
  } catch {
    return [];
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Unable to read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

export const SharedAiAssistant: React.FC<SharedAiAssistantProps> = ({
  module,
  moduleTitle,
  contextSnapshot,
  arbitrageConfig,
  latestDoctorReport,
  onDismissDoctorReport,
  onExecuteBrainActions,
  onRecordError,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [activeTool, setActiveTool] = useState<'chat' | 'arbitrage_audit'>('chat');
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<ChatTurn[]>(() => loadSavedHistory());
  const [loading, setLoading] = useState(false);
  const [brainStatus, setBrainStatus] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Voice conversation state
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceName, setVoiceName] = useState<VoicePersona>('Kore');
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const activeStreamRef = useRef<MediaStream | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  // Live quotes for the Arbitrage Audit tool
  const [arbRows, setArbRows] = useState<ArbitrageScanRow[]>([]);
  const [arbFetchedAt, setArbFetchedAt] = useState<string | null>(null);
  const [loadingArb, setLoadingArb] = useState(false);
  const [arbError, setArbError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // ignore storage quota errors
    }
  }, [messages]);

  useEffect(() => {
    if (expanded && activeTool === 'chat') {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [messages, loading, expanded, activeTool]);

  useEffect(() => {
    return () => {
      if (activeStreamRef.current) {
        activeStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
      }
    };
  }, []);

  const onRecordErrorRef = useRef(onRecordError);
  onRecordErrorRef.current = onRecordError;

  const stopAudioPlayback = useCallback(() => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current = null;
    }
    setSpeakingTurnId(null);
  }, []);

  const speakText = useCallback(
    async (turnId: string, textToSpeak: string) => {
      if (speakingTurnId === turnId) {
        stopAudioPlayback();
        return;
      }
      stopAudioPlayback();
      setSpeakingTurnId(turnId);
      try {
        const json = await postAiJson<{
          ok?: boolean;
          audioBase64?: string;
          mimeType?: string;
          error?: string;
        }>('/api/ai/speak', { text: textToSpeak, voiceName });
        if (!json.ok || !json.audioBase64) {
          if ('speechSynthesis' in window) {
            const u = new SpeechSynthesisUtterance(textToSpeak);
            u.onend = () => setSpeakingTurnId(null);
            u.onerror = () => setSpeakingTurnId(null);
            window.speechSynthesis.cancel();
            window.speechSynthesis.speak(u);
            return;
          }
          setSpeakingTurnId(null);
          const msg = json.error || 'Unable to synthesize voice reply.';
          setErrorMsg(msg);
          onRecordErrorRef.current?.('AI Brain Voice', msg);
          return;
        }
        const audio = new Audio(`data:${json.mimeType || 'audio/wav'};base64,${json.audioBase64}`);
        audioPlayerRef.current = audio;
        audio.onended = () => setSpeakingTurnId(null);
        audio.onerror = () => setSpeakingTurnId(null);
        await audio.play();
      } catch (err) {
        if ('speechSynthesis' in window) {
          const u = new SpeechSynthesisUtterance(textToSpeak);
          u.onend = () => setSpeakingTurnId(null);
          u.onerror = () => setSpeakingTurnId(null);
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(u);
          return;
        }
        setSpeakingTurnId(null);
        const msg = err instanceof Error ? err.message : 'Unable to play spoken AI response.';
        setErrorMsg(msg);
        onRecordErrorRef.current?.('AI Brain Voice', msg);
      }
    },
    [speakingTurnId, stopAudioPlayback, voiceName]
  );

  const fetchArbitrageSnapshot = useCallback(async () => {
    setLoadingArb(true);
    setArbError(null);
    try {
      const data = await fetchJson<{ fetchedAt?: string; rows?: ArbitrageScanRow[]; error?: string }>(
        '/api/crypto/arbitrage',
        { headers: { Accept: 'application/json' } }
      );
      setArbRows(Array.isArray(data.rows) ? data.rows : []);
      setArbFetchedAt(data.fetchedAt || new Date().toISOString());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch multi-exchange prices.';
      setArbError(msg);
      onRecordErrorRef.current?.('Copilot Arbitrage Audit', msg);
    } finally {
      setLoadingArb(false);
    }
  }, []);

  useEffect(() => {
    if (
      expanded &&
      activeTool === 'arbitrage_audit' &&
      arbRows.length === 0 &&
      !arbFetchedAt &&
      !loadingArb &&
      !arbError
    ) {
      void fetchArbitrageSnapshot();
    }
  }, [expanded, activeTool, arbRows.length, arbFetchedAt, loadingArb, arbError, fetchArbitrageSnapshot]);

  const presets = MODULE_PRESETS[module] || MODULE_PRESETS.portfolio;

  const sendMessageToBrain = useCallback(
    async (
      promptText: string,
      options?: { extraContext?: Record<string, unknown>; viaVoice?: boolean }
    ) => {
      const trimmed = promptText.trim();
      if (!trimmed || loading) return;

      setExpanded(true);
      setActiveTool('chat');
      setLoading(true);
      setBrainStatus('Checking the server…');
      setErrorMsg(null);

      const userTurn: ChatTurn = {
        id: `usr-${Date.now()}`,
        role: 'user',
        text: trimmed,
        timestamp: new Date().toISOString(),
        module: moduleTitle,
        viaVoice: options?.viaVoice,
      };

      const historyBefore = messages.slice(-20).map((m) => ({ role: m.role, text: m.text }));
      setMessages((prev) => [...prev, userTurn]);
      setQuestion('');

      try {
        const json = (await sendAiChat(
          {
            module,
            message: trimmed,
            history: historyBefore,
            context: options?.extraContext
              ? { ...contextSnapshot, ...options.extraContext }
              : contextSnapshot,
          },
          (status) => setBrainStatus(status),
        )) as {
          ok?: boolean;
          text?: string;
          actions?: BrainPlannedAction[];
          serverReceipts?: BrainActionReceipt[];
          generatedAt?: string;
          error?: string;
        };

        if (!json.ok || !json.text) {
          const msg = json.error || 'AI Brain returned an incomplete JSON payload from /api/ai/chat.';
          setErrorMsg(msg);
          onRecordError?.('AI Brain', msg);
          return;
        }

        const combinedReceipts: BrainActionReceipt[] = Array.isArray(json.serverReceipts)
          ? [...json.serverReceipts]
          : [];

        if (Array.isArray(json.actions) && json.actions.length > 0 && onExecuteBrainActions) {
          try {
            const clientReceipts = await onExecuteBrainActions(json.actions);
            combinedReceipts.push(...clientReceipts);
          } catch (execErr) {
            combinedReceipts.push({
              name: 'App Action Runner',
              ok: false,
              summary: execErr instanceof Error ? execErr.message : 'Failed executing client app actions.',
            });
          }
        }

        const modelTurn: ChatTurn = {
          id: `mdl-${Date.now()}`,
          role: 'model',
          text: json.text,
          timestamp: json.generatedAt || new Date().toISOString(),
          module: moduleTitle,
          actions: combinedReceipts.length > 0 ? combinedReceipts : undefined,
        };
        setMessages((prev) => [...prev, modelTurn]);

        if (speakReplies) {
          void speakText(modelTurn.id, modelTurn.text);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reach /api/ai/chat.';
        setErrorMsg(msg);
        onRecordError?.('AI Brain', msg);
      } finally {
        setLoading(false);
        setBrainStatus(null);
      }
    },
    [loading, module, moduleTitle, messages, contextSnapshot, onExecuteBrainActions, onRecordError, speakReplies, speakText]
  );

  const toggleVoiceRecording = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Microphone recording is not supported in this browser environment.');
      return;
    }

    setExpanded(true);
    setActiveTool('chat');
    setErrorMsg(null);
    stopAudioPlayback();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      activeStreamRef.current = stream;
      audioChunksRef.current = [];

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = chosenType ? new MediaRecorder(stream, { mimeType: chosenType }) : new MediaRecorder(stream);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        activeStreamRef.current = null;
        const mimeType = recorder.mimeType || 'audio/webm';
        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
        audioChunksRef.current = [];

        if (audioBlob.size < 300) {
          setErrorMsg('Recording was too short. Tap the mic, speak clearly, then tap again to send.');
          return;
        }

        setIsTranscribing(true);
        try {
          const audioBase64 = await blobToBase64(audioBlob);
          const json = await postAiJson<{ ok?: boolean; transcript?: string; error?: string }>(
            '/api/ai/transcribe',
            { audioBase64, mimeType }
          );
          if (!json.ok || !json.transcript) {
            const msg = json.error || 'Could not transcribe voice recording.';
            setErrorMsg(msg);
            onRecordError?.('AI Brain Mic', msg);
            return;
          }
          await sendMessageToBrain(json.transcript, { viaVoice: true });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Voice upload failed.';
          setErrorMsg(msg);
          onRecordError?.('AI Brain Mic', msg);
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch (err) {
      const msg =
        err instanceof Error
          ? `Microphone permission or access error: ${err.message}`
          : 'Unable to access microphone.';
      setErrorMsg(msg);
      onRecordError?.('AI Brain Mic', msg);
    }
  };

  const handleAskAiAudit = ({
    row,
    audit,
    config,
  }: {
    row: ArbitrageScanRow;
    audit: SelectedExchangeArbitrageAudit;
    config: ArbitrageBotConfig;
  }) => {
    const buyName = ARBITRAGE_VENUE_LABELS[audit.buyVenue];
    const sellName = ARBITRAGE_VENUE_LABELS[audit.sellVenue];
    const prompt = `Audit this simulated Paper Arbitrage Audit for ${row.symbol}: Buy on ${buyName} ($${audit.buyPrice?.toFixed(2) ?? 'N/A'}), Sell on ${sellName} ($${audit.sellPrice?.toFixed(2) ?? 'N/A'}). On $${config.tradeNotionalUsd.toFixed(2)} notional, the calculated price gap is ${audit.grossUsd >= 0 ? '+' : '-'}$${Math.abs(audit.grossUsd).toFixed(2)} (${audit.grossGapPct.toFixed(3)}%), Leg 1 buy fee (${config.buyLegFeeBps} bps) is -$${audit.buyFeeUsd.toFixed(2)}, Leg 2 sell fee (${config.sellLegFeeBps} bps) is -$${audit.sellFeeUsd.toFixed(2)} (total -$${audit.totalFeesUsd.toFixed(2)}), leaving a Paper net P&L of ${audit.netAfterFeeUsd >= 0 ? '+' : '-'}$${Math.abs(audit.netAfterFeeUsd).toFixed(2)}. Explain why fees/slippage/execution latency matter and confirm these are hypothetical Paper results.`;

    void sendMessageToBrain(prompt, {
      extraContext: {
        arbitrageAuditPaper: {
          mode: 'Paper (Hypothetical / Simulated)',
          symbol: row.symbol,
          buyExchange: buyName,
          buyPriceUsd: audit.buyPrice,
          sellExchange: sellName,
          sellPriceUsd: audit.sellPrice,
          unitSpreadUsd: Number(audit.unitSpreadUsd.toFixed(4)),
          grossGapPct: audit.grossGapPct,
          notionalUsd: config.tradeNotionalUsd,
          grossGapUsd: Number(audit.grossUsd.toFixed(2)),
          buyLegFeeBps: config.buyLegFeeBps,
          buyLegFeeUsd: Number(audit.buyFeeUsd.toFixed(2)),
          sellLegFeeBps: config.sellLegFeeBps,
          sellLegFeeUsd: Number(audit.sellFeeUsd.toFixed(2)),
          totalTwoLegFeesUsd: Number(audit.totalFeesUsd.toFixed(2)),
          paperNetProfitLossUsd: Number(audit.netAfterFeeUsd.toFixed(2)),
          paperNetProfitLossPct: Number(audit.netAfterFeePct.toFixed(4)),
          verdict: audit.verdict,
        },
      },
    });
  };

  return (
    <section className="glass-panel rounded-xl overflow-hidden">
      {latestDoctorReport && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-500/25 bg-sky-500/10 px-4 py-2 text-xs text-sky-900 dark:text-sky-200 sm:px-5">
          <span>
            <strong className="font-semibold">App Doctor:</strong> {latestDoctorReport}
          </span>
          {onDismissDoctorReport && (
            <button
              type="button"
              onClick={onDismissDoctorReport}
              className="text-[11px] font-semibold text-sky-700 hover:underline dark:text-sky-300 whitespace-nowrap"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-400/20">
            <Brain className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <span>Alpha Genesis Built-In AI Brain</span>
              <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">
                Screen: {moduleTitle} · {messages.length} turns in memory
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Full multi-turn memory &amp; voice chat across live quotes &amp; paper balances · Not a licensed broker
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {presets.map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={loading || isTranscribing}
              onClick={() => void sendMessageToBrain(preset.prompt)}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            disabled={loading || isTranscribing}
            onClick={() =>
              void sendMessageToBrain(
                'Run a full system check, flush stale caches, verify TypeScript/code health, and fix any feed, ticket sync, or app issues.'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300 whitespace-nowrap shrink-0"
          >
            <Wrench className="h-3.5 w-3.5" />
            Fix &amp; Check App
          </button>
          <button
            type="button"
            onClick={() => void toggleVoiceRecording()}
            disabled={loading || isTranscribing}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              isRecording
                ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
            }`}
          >
            {isRecording ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            {isRecording ? 'Stop & Send' : isTranscribing ? 'Listening...' : 'Talk'}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTool('arbitrage_audit');
              setExpanded(true);
            }}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              expanded && activeTool === 'arbitrage_audit'
                ? 'border-sky-500 bg-sky-600 text-white'
                : 'border-sky-500/40 bg-sky-500/10 text-sky-700 hover:bg-sky-500/20 dark:text-sky-300'
            }`}
          >
            <Scale className="h-3.5 w-3.5" />
            Arbitrage Audit (Paper)
          </button>
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            {expanded ? 'Hide AI Brain' : 'Talk to AI Brain'}
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-slate-200/80 px-4 py-4 sm:px-5 space-y-4 dark:border-slate-800/80">
          {/* Copilot Mode Switcher + Voice Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950/70">
              <button
                type="button"
                onClick={() => setActiveTool('chat')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTool === 'chat'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Live Brain Conversation
              </button>
              <button
                type="button"
                onClick={() => setActiveTool('arbitrage_audit')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTool === 'arbitrage_audit'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Scale className="h-3.5 w-3.5" />
                Arbitrage Audit (Paper)
              </button>
            </div>

            {activeTool === 'chat' ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    if (speakReplies) stopAudioPlayback();
                    setSpeakReplies((v) => !v);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors ${
                    speakReplies
                      ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  {speakReplies ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                  {speakReplies ? 'Voice Replies On' : 'Voice Replies Off'}
                </button>
                <select
                  aria-label="AI Voice Persona"
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value as VoicePersona)}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <option value="Kore">Voice: Kore</option>
                  <option value="Puck">Voice: Puck</option>
                  <option value="Charon">Voice: Charon</option>
                  <option value="Fenrir">Voice: Fenrir</option>
                  <option value="Zephyr">Voice: Zephyr</option>
                </select>
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      stopAudioPlayback();
                      setMessages([]);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear Thread
                  </button>
                )}
              </div>
            ) : (
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                Paper results (Hypothetical) · Does not account for slippage or execution latency
              </span>
            )}
          </div>

          {activeTool === 'arbitrage_audit' && (
            <ArbitrageAuditTool
              rows={arbRows}
              fetchedAt={arbFetchedAt}
              loading={loadingArb}
              error={arbError}
              config={arbitrageConfig ?? DEFAULT_ARB_CONFIG}
              onRefresh={() => void fetchArbitrageSnapshot()}
              onAskAiAudit={handleAskAiAudit}
              aiLoading={loading}
              compact
            />
          )}

          {/* Persistent Multi-Turn Conversation Thread */}
          {activeTool === 'chat' && (
            <div className="max-h-80 overflow-y-auto rounded-lg border border-slate-200/80 bg-slate-50/70 p-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-950/60">
              {messages.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1">
                  <div className="font-semibold text-slate-700 dark:text-slate-200">
                    Talk or type naturally — the AI Brain remembers our conversation across tabs.
                  </div>
                  <div>
                    Ask about any stock or crypto price, your paper holdings, 7-algorithm signals, or ask me to explain strategies in plain English.
                  </div>
                </div>
              ) : (
                messages.map((turn) => (
                  <div
                    key={turn.id}
                    className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed space-y-1 ${
                        turn.role === 'user'
                          ? 'bg-slate-900 text-white dark:bg-sky-600'
                          : 'border border-slate-200 bg-white text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 text-[10px] opacity-75">
                        <span className="font-semibold">
                          {turn.role === 'user' ? (turn.viaVoice ? 'You (Voice)' : 'You') : 'Alpha Genesis AI Brain'}
                          {' · '}
                          {turn.module}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono">
                            {new Date(turn.timestamp).toLocaleTimeString('en-US', { hour12: false })}
                          </span>
                          {turn.role === 'model' && (
                            <button
                              type="button"
                              aria-label="Speak AI response"
                              onClick={() => void speakText(turn.id, turn.text)}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              {speakingTurnId === turn.id ? (
                                <VolumeX className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                              ) : (
                                <Volume2 className="h-3 w-3" />
                              )}
                              <span>{speakingTurnId === turn.id ? 'Stop' : 'Listen'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="whitespace-pre-wrap">{turn.text}</div>
                      {turn.actions && turn.actions.length > 0 && (
                        <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-1">
                          {turn.actions.map((act, i) => (
                            <div
                              key={`${turn.id}-act-${i}`}
                              className={`rounded-md border px-2 py-1 text-[11px] ${
                                act.ok
                                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300'
                                  : 'border-amber-200 bg-amber-50/70 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-300'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 font-semibold">
                                <CheckCircle2 className="h-3 w-3 shrink-0" />
                                <span>
                                  {act.name}: {act.summary}
                                </span>
                              </div>
                              {act.details && act.details.length > 0 && (
                                <ul className="mt-0.5 pl-4 list-disc text-[10px] opacity-90">
                                  {act.details.map((d, di) => (
                                    <li key={di}>{d}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
              {(loading || isTranscribing) && (
                <div className="flex justify-start">
                  <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-600" />
                    <span>{isTranscribing ? 'Listening to your voice...' : brainStatus || 'AI Brain is thinking...'}</span>
                  </div>
                </div>
              )}
              <div ref={threadEndRef} />
            </div>
          )}

          {/* Talk + Text Input Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessageToBrain(question);
            }}
            className="flex flex-wrap gap-2"
          >
            <button
              type="button"
              onClick={() => void toggleVoiceRecording()}
              disabled={loading || isTranscribing}
              title={isRecording ? 'Stop recording and send to AI Brain' : 'Speak to the AI Brain'}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isRecording
                  ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
              }`}
            >
              {isRecording ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              {isRecording ? 'Stop' : 'Speak'}
            </button>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={`Talk or type anything to the AI Brain (context: ${moduleTitle})...`}
              className="flex-1 min-w-[220px] rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={loading || isTranscribing || !question.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              {loading ? 'Thinking...' : 'Send'}
            </button>
          </form>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">AI Brain error</div>
                <div className="mt-0.5">{errorMsg}</div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
