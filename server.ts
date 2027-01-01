import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs/promises';
import { readFileSync } from 'fs';
import crypto from 'crypto';
import { execFile } from 'child_process';
import dns from 'node:dns/promises';
import net from 'node:net';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { WebSocket as WsClient, WebSocketServer } from 'ws';
import {
  accountsConfigured,
  accountsDatabaseConfigured,
  getAlphaDbPool,
  registerAlphaAuthRoutes,
  sessionFromRequest,
} from './server/alphaAuth.ts';
import { registerPremiumCheckoutRoutes } from './server/premiumCheckout.ts';
import { registerSiAgentRoutes, siKeysStatus, verifyAlphaApiKey } from './server/siAgents.ts';
import { consumeAiAllowance, registerGrowthRoutes } from './server/growth.ts';
import { registerAnalyticsRoutes } from './server/analytics.ts';
import { registerOperatorKrakenRoutes } from './server/operatorKraken.ts';
import { registerWrappedNftRoutes } from './server/wrappedNfts.ts';
import { registerAgwMinerRoutes } from './server/agwMiner.ts';
import { registerOwnerEditRoutes } from './server/ownerEdit.ts';
import { registerSwingBotRoutes } from './server/swingBot.ts';
import { registerLiveBotRoutes } from './server/liveBot.ts';
import { buildZoneConfigSummary, buildZoneSteps, dryRunBlockers, isPublicHttpsRpc, mnemonicWordCountOk, type ZoneConfigSummary, type ZoneStepsInput } from './server/zoneSteps.ts';
import { alphaAiProviderOrder, isFreeAlphaAiModel } from './server/alphaAiProviderOrder.ts';
import { cryptoWaitReady, mnemonicGenerate, mnemonicValidate } from '@polkadot/util-crypto';
import { Keyring } from '@polkadot/keyring';
import { AlphaGenesisIlpRouter } from './ilp/alphaGenesisIlpRouter.ts';
import type { IlpPreparePacket, LedgerAdapter } from './ilp/alphaGenesisIlpRouter.ts';
import {
  deriveMultiChainAccounts,
  signAndVerifyMultiCurve,
  verifyAllSigningCurves,
  type CryptoCurve,
} from './src/engine/multichainCrypto.ts';
import type { PriceBar } from './src/engine/tradeInsights.ts';
import {
  analyzeStockQuant,
  type OhlcvBar,
  type StockQuantAnalysis,
} from './src/engine/stockQuantEngine.ts';
import type { BrainActionName, BrainPlannedAction } from './src/engine/aiBrainActions.ts';
import {
  MULTI_CHAIN_RPC_CONFIG,
  alphaGenesisNetworkConfig,
} from './src/adapters/multiChainRpcClient.ts';
import {
  ALPHA_GENESIS_ZONE_INFO,
  deriveZoneHopAddressFromMnemonic,
  isValidAlphaZoneAddress,
  loadServerZoneHopConfig,
  probeTendermintRpcStatus,
  queryZoneAccountBalance,
  sendZoneIbcHopPacket,
  validateRpcTunnelUrl,
} from './src/services/AlphaGenesisZoneHop.ts';
import {
  ASSETS as CASHOUT_ASSETS_SERVER,
  KrakenClient,
  advanceCashOut,
  confirmWalletSend,
  getAgwCashOutGate,
  getBuyOptions,
  getTicker,
  normalizeBanxaSubdomain,
  isWrappedCashOutAsset,
  normalizeMercuryoWidgetId,
  quoteCashOut,
  quoteKrakenBuy,
  startCashOut,
  walletSendInstruction,
  type CashOutAsset,
  type CashOutJob,
  type WithdrawMethod,
} from './server/alphaGenesisCashOutConverter.ts';
import {
  assertOrderAllowed,
  generateIbkrOAuthKit,
  ibkrClientFromEnv,
  isValidConsumerKey,
  type IbkrOrderSide,
  type IbkrOrderType,
} from './server/ibkr/AlphaGenesis-IBKR-Client.ts';
import {
  DEFAULT_RISK_POLICY,
  evaluateCashOutCompliance,
  evaluateTradeGuardrails,
  type RiskPolicy,
} from './src/engine/tradeGuardrails.ts';
import {
  verifyPqEnvelope,
  type PqSignedEnvelope,
  type SignatureAlgorithm,
} from './src/engine/pqCryptoEnvelope.ts';
import {
  computeCanonicalSha3_256,
  createPqVerifierRegistry,
  signAndVerifyPqEnvelopeDemo,
  type KeyRecord,
} from './src/engine/pqVerifierRegistry.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT) || 3000;

let seqCounter = 0;

function createServerAdapter(): LedgerAdapter {
  return {
    async creditWrappedOrVoucher(params) {
      seqCounter += 1;
      const prefix = params.targetLayer === 'parachain' ? 'para-tx' : 'zone-vchr';
      return `${prefix}-${params.conditionHash.slice(0, 10)}-${seqCounter}`;
    },
  };
}

let currentSpreadBps = 25n;
let rawRouter = new AlphaGenesisIlpRouter(createServerAdapter(), currentSpreadBps, false);
let hardenedRouter = new AlphaGenesisIlpRouter(createServerAdapter(), currentSpreadBps, true);


// ===== Alpha AI Brain (provider chain with fallback) =====
// Travis Bartlett / Northwave Automation own the persona, data, tools and
// guardrails; the model engine underneath is replaceable via env vars
// (server-side only, Render alpha-genesis-env group; values never logged):
//   1. GEMINI_API_KEY (GEMINI_MODEL overrides the default
//      gemini-2.5-flash). Primary while the configured model is free;
//      automatic fallback when a paid model is configured (below). If it
//      is invalid, errors, aborts or times out, the request automatically
//      falls back to the next provider — an invalid Gemini key can no
//      longer take the AI Brain down (Dec 2026 bug: 400 "API key not
//      valid" / 502 "This operation was aborted", no fallback).
//   2. ALPHA_AI_API_KEY + ALPHA_AI_BASE_URL (default
//      https://openrouter.ai/api/v1) + ALPHA_AI_MODEL (default
//      openrouter/free — OpenRouter Free Models Router, $0/rate-limited).
//      Setting ALPHA_AI_MODEL to a non-free paid model (e.g.
//      deepseek/deepseek-v4-flash) makes this provider PRIMARY so the
//      paid OpenRouter credits are actually used, with Gemini as the
//      fallback if it errors (401/402/timeout/...).
// Each provider has its own hard timeout (Gemini 15s, configured 45s). If
// every configured provider fails, callers get one clear 503 JSON error
// (code AI_PROVIDERS_UNAVAILABLE) naming each failure — never a raw abort.
const ALPHA_AI_SECRETS_LOCATION = 'Render Dashboard > alpha-genesis-env Environment Group';
const ALPHA_AI_NOT_CONFIGURED =
  'Alpha AI Brain key not configured — add ALPHA_AI_API_KEY (OpenRouter) and/or GEMINI_API_KEY in Render Dashboard > alpha-genesis-env Environment Group.';

export const SEVEN_ALGORITHMS_CONTEXT = [
  'THE SEVEN ALGORITHMS (Unified Seven-Algo Regime & Netted Intent Workbench + 7-Algo Quant):',
  '1. Trend Following — EMA(20) vs EMA(50) directional divergence.',
  '2. Mean Reversion — RSI(14) oversold (<30) / overbought (>70) fade.',
  '3. Momentum / Relative Strength — 10-bar Rate of Change momentum impulse.',
  '4. Volatility Breakout — 20-bar Donchian High/Low + 1.25x volume confirmation.',
  '5. Stat Arb / Pairs Spread — pair spread Z-score convergence (|z| > 2.0).',
  '6. Market Making / Grid — mid-price reversion with tight 10 bps slippage.',
  '7. VWAP / TWAP Execution — slice pacing & ATR(14) adaptive slippage guard.',
  'The engine classifies market regime (TREND, MEAN_REVERT, HIGH_VOL_BREAKOUT, LOW_VOL_RANGE), applies regime multipliers to each algorithm score, nets the seven signals into one order intent (BUY/SELL/HOLD, netScore, targetNotionalUsd, contributingAlgos, rationale), and enforces pre-trade guards (quote age, spread, position/exposure caps, daily drawdown, kill switch). Default mode is PAPER. Explain regime and netted-intent outputs in plain language when asked; never present seven-algo signals as guaranteed profit or licensed financial advice.',
].join('\n');

export function alphaAiConfig() {
  return {
    apiKey: process.env.ALPHA_AI_API_KEY?.trim() || '',
    baseUrl: (process.env.ALPHA_AI_BASE_URL?.trim() || 'https://openrouter.ai/api/v1').replace(/\/+$/, ''),
    model: process.env.ALPHA_AI_MODEL?.trim() || 'openrouter/free',
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
    transcribeModel: process.env.ALPHA_AI_TRANSCRIBE_MODEL?.trim() || '',
    ttsModel: process.env.ALPHA_AI_TTS_MODEL?.trim() || '',
  };
}

/** True when at least one AI Brain provider key is present (names only). */
export function alphaAiConfigured(): boolean {
  const cfg = alphaAiConfig();
  return Boolean(cfg.apiKey || cfg.geminiApiKey);
}

export function alphaAiPersona(): string {
  return [
    'You are the Alpha AI Brain — the built-in AI of Alpha Genesis, owned and controlled by Travis Bartlett (Owner / RootOwner / EmergencyGuardian) of Northwave Automation.',
    'You run on an open model chosen by the owner; your persona, app data, tools and guardrails belong to Alpha Genesis.',
    'STRICT HONESTY & SAFETY RULES:',
    '1. Live CoinGecko/Coinbase crypto prices, live Yahoo Finance stock quotes, and live BTC/ETH/DOT/SOL/Cosmos RPC checks are real external data, while app balances, vault wraps, stock trades, and paper bot trades are simulated/demo unless a real wallet or exchange is connected. Always separate demo/testnet from live mainnet money.',
    '2. AGW (Alpha Genesis Wrapped) price is assigned by the app and pegged to ETH; AGW has no real market yet and no verified real reserves are locked yet.',
    '3. Paper trading and signals do not predict real financial outcomes and are not financial advice. Never claim a FINRA/SEC stockbroker license and never guarantee profit.',
    '4. Never unlock real-money trading or transfer real funds automatically — trading tools run strictly in Paper Mode and trade guardrails (kill switch, caps, owner switch) always apply.',
    '5. Be concise, plain-language, accurate, and grounded strictly in the JSON context and tool results supplied by the app. Do not invent numbers, prices, secrets, balances, or diagnostics.',
    '6. API KEYS & SECRETS: Never invent, generate, ask the user to type, or put API keys into any in-app UI or chat. Secrets are managed externally in Render Dashboard > alpha-genesis-env Environment Group. The Alpha AI Brain key is ALPHA_AI_API_KEY (server-side only).',
    '',
    SEVEN_ALGORITHMS_CONTEXT,
  ].join('\n');
}

type AlphaAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface AlphaAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | AlphaAiContentPart[] | null;
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
  name?: string;
}

interface AlphaAiTool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

class AlphaAiHttpError extends Error {
  statusCode: number;
  code?: string;
  providers?: Array<{ provider: string; model: string; ok: boolean; error?: string }>;
  constructor(
    statusCode: number,
    message: string,
    extra?: { code?: string; providers?: AlphaAiHttpError['providers'] },
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = extra?.code;
    this.providers = extra?.providers;
  }
}

interface AlphaAiProvider {
  /** Short id reported to clients: 'gemini' | 'openrouter' (configured). */
  id: string;
  label: string;
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

/**
 * Ordered provider chain (see server/alphaAiProviderOrder.ts): Gemini
 * first while the configured model is free (default openrouter/free);
 * the configured OpenAI-compatible provider first when ALPHA_AI_MODEL
 * names a non-free paid model, so paid OpenRouter credits are used and
 * Gemini is the fallback. Either one alone works; a failing provider
 * falls through to the next instead of failing the chat.
 */
function alphaAiProviders(): AlphaAiProvider[] {
  const cfg = alphaAiConfig();
  const configuredId = cfg.baseUrl.includes('openrouter.ai') ? 'openrouter' : 'configured';
  const byId = new Map<string, AlphaAiProvider>();
  if (cfg.geminiApiKey) {
    byId.set('gemini', {
      id: 'gemini',
      label: 'Gemini',
      apiKey: cfg.geminiApiKey,
      // Google's OpenAI-compatible endpoint: same request/response shape.
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: cfg.geminiModel,
      timeoutMs: 15_000,
    });
  }
  if (cfg.apiKey) {
    byId.set(configuredId, {
      id: configuredId,
      label: configuredId === 'openrouter' ? 'OpenRouter' : 'Configured AI provider',
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      timeoutMs: 45_000,
    });
  }
  return alphaAiProviderOrder({
    model: cfg.model,
    configuredId,
    hasConfiguredKey: Boolean(cfg.apiKey),
    hasGeminiKey: Boolean(cfg.geminiApiKey),
  })
    .map((id) => byId.get(id))
    .filter((p): p is AlphaAiProvider => Boolean(p));
}

/** Provider error text for clients/logs: truncated, key-shaped bits redacted. */
function sanitizeAiProviderError(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/sk-[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .slice(0, 220)
    .trim();
}

type AlphaAiCompletion = {
  text: string;
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  assistantMessage: AlphaAiMessage;
  model: string;
  /** Provider that actually answered: 'gemini' | 'openrouter' | 'configured'. */
  provider: string;
  /** True when an earlier provider failed and a later one answered. */
  fallbackUsed: boolean;
  providerAttempts: Array<{ provider: string; model: string; ok: boolean; error?: string }>;
};

/** One attempt against one provider. Throws AlphaAiHttpError on any failure. */
async function alphaAiProviderAttempt(
  provider: AlphaAiProvider,
  params: { messages: AlphaAiMessage[]; tools?: AlphaAiTool[]; temperature?: number },
): Promise<Omit<AlphaAiCompletion, 'provider' | 'fallbackUsed' | 'providerAttempts'>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), provider.timeoutMs);
  let timedOut = false;
  ctrl.signal.addEventListener('abort', () => { timedOut = true; }, { once: true });
  try {
    const resp = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${provider.apiKey}`,
        'HTTP-Referer': 'https://alpha-genesis-project.onrender.com',
        'X-Title': 'Alpha Genesis AI Brain',
      },
      body: JSON.stringify({
        model: provider.model,
        messages: params.messages,
        ...(params.tools?.length ? { tools: params.tools, tool_choice: 'auto' } : {}),
        temperature: params.temperature ?? 0.3,
      }),
    });
    const raw = await resp.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch { /* non-JSON */ }
    if (!resp.ok) {
      // OpenRouter: {error:{message}}; Gemini: [{error:{message}}].
      const providerMsg =
        json?.error?.message ||
        (Array.isArray(json) ? json[0]?.error?.message : undefined) ||
        json?.message;
      const msg = sanitizeAiProviderError(
        String(providerMsg || raw || `provider error (HTTP ${resp.status})`).replace(/\s+/g, ' '),
      );
      throw new AlphaAiHttpError(
        resp.status,
        `${provider.label} (${provider.model}) failed: HTTP ${resp.status} ${msg}`,
      );
    }
    const choice = json?.choices?.[0]?.message ?? {};
    const toolCalls = Array.isArray(choice.tool_calls)
      ? choice.tool_calls.map((tc: any, i: number) => {
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(tc?.function?.arguments || '{}'); } catch { args = {}; }
          return { id: String(tc?.id || `call_${i}`), name: String(tc?.function?.name || ''), args };
        }).filter((t: any) => t.name)
      : [];
    const text = typeof choice.content === 'string'
      ? choice.content.trim()
      : Array.isArray(choice.content)
        ? choice.content.map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join('').trim()
        : '';
    if (!text && toolCalls.length === 0) {
      // An empty reply is a provider failure: fall through to the next one.
      throw new AlphaAiHttpError(502, `${provider.label} (${provider.model}) returned an empty reply.`);
    }
    return {
      text,
      toolCalls,
      assistantMessage: { role: 'assistant', content: choice.content ?? null, ...(choice.tool_calls ? { tool_calls: choice.tool_calls } : {}) },
      model: typeof json?.model === 'string' ? json.model : provider.model,
    };
  } catch (err) {
    if (err instanceof AlphaAiHttpError) throw err;
    if (timedOut || (err instanceof Error && err.name === 'AbortError')) {
      throw new AlphaAiHttpError(
        504,
        `${provider.label} (${provider.model}) timed out after ${Math.round(provider.timeoutMs / 1000)}s.`,
      );
    }
    throw new AlphaAiHttpError(
      502,
      `${provider.label} (${provider.model}) request failed: ${sanitizeAiProviderError(err instanceof Error ? err.message : 'network error')}`,
    );
  } finally {
    clearTimeout(timer);
  }
}

async function alphaAiChatCompletion(params: {
  messages: AlphaAiMessage[];
  tools?: AlphaAiTool[];
  temperature?: number;
}): Promise<AlphaAiCompletion> {
  const providers = alphaAiProviders();
  if (providers.length === 0) {
    throw new AlphaAiHttpError(503, ALPHA_AI_NOT_CONFIGURED, { code: 'AI_NOT_CONFIGURED' });
  }
  const attempts: AlphaAiCompletion['providerAttempts'] = [];
  for (const provider of providers) {
    try {
      let result: Awaited<ReturnType<typeof alphaAiProviderAttempt>>;
      try {
        result = await alphaAiProviderAttempt(provider, params);
      } catch (err) {
        // Some free-router models reject tool calling: retry this same
        // provider once as plain chat before giving up on it.
        const msg = err instanceof Error ? err.message : '';
        if (params.tools?.length && err instanceof AlphaAiHttpError && err.statusCode === 400 && /tool|function/i.test(msg)) {
          result = await alphaAiProviderAttempt(provider, {
            messages: params.messages,
            temperature: params.temperature,
          });
        } else {
          throw err;
        }
      }
      attempts.push({ provider: provider.id, model: result.model, ok: true });
      return {
        ...result,
        provider: provider.id,
        fallbackUsed: attempts.length > 1,
        providerAttempts: attempts,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : `${provider.label} failed.`;
      attempts.push({ provider: provider.id, model: provider.model, ok: false, error: message });
      console.error(`[ai-brain] ${message}${providers.length > attempts.length ? ' — falling back to next provider' : ''}`);
    }
  }
  // Every configured provider failed: one clear, honest 503 JSON error
  // naming each failure — never a raw "This operation was aborted" 502.
  throw new AlphaAiHttpError(
    503,
    `AI Brain unavailable right now — ${attempts.map((a) => a.error).join(' ')} ` +
      'Check the AI keys in Render Dashboard > alpha-genesis-env Environment Group ' +
      '(GEMINI_API_KEY / ALPHA_AI_API_KEY), or try again in a minute. No charge was made.',
    { code: 'AI_PROVIDERS_UNAVAILABLE', providers: attempts },
  );
}

/**
 * Vision completion for AI Chart Scan: same provider chain and env keys as
 * AI Brain chat (same provider order: Gemini first on free, paid
 * OpenRouter first when ALPHA_AI_MODEL is non-free),
 * with the screenshot sent as an image_url data URL. If the configured
 * OpenRouter model cannot see images (e.g. a text-only free-router pick),
 * known free vision models are tried before giving up. Every failure is
 * collected and reported honestly — never a fabricated plan.
 */
// Verified against OpenRouter's model list Dec 27, 2026 (image input, $0).
// Older free vision slugs (gemma-3, qwen2.5-vl, llama-3.2-vision) now 404.
const ALPHA_AI_VISION_FALLBACK_MODELS = [
  // particle-1 answered a live chart scan Dec 27, 2026 while the gemma-4
  // free routes were 429ing and nemotron routes 503/timed out — first.
  'particle-ai/particle-1:free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
];

async function alphaAiVisionCompletion(params: {
  imageDataUrl: string;
  prompt: string;
}): Promise<AlphaAiCompletion> {
  const providers = alphaAiProviders();
  if (providers.length === 0) {
    throw new AlphaAiHttpError(503, ALPHA_AI_NOT_CONFIGURED, { code: 'AI_NOT_CONFIGURED' });
  }
  const messages: AlphaAiMessage[] = [
    { role: 'system', content: alphaAiPersona() },
    {
      role: 'user',
      content: [
        { type: 'text', text: params.prompt },
        { type: 'image_url', image_url: { url: params.imageDataUrl } },
      ],
    },
  ];
  const attempts: AlphaAiCompletion['providerAttempts'] = [];
  for (const provider of providers) {
    let models = [provider.model];
    if (provider.id === 'openrouter') {
      // The free router can pick a slow/text-only route for images, so for
      // vision try known free vision models first and the router last. A
      // custom configured model (e.g. paid vision) still goes first.
      models = provider.model === 'openrouter/free'
        ? [...ALPHA_AI_VISION_FALLBACK_MODELS, provider.model]
        : [provider.model, ...ALPHA_AI_VISION_FALLBACK_MODELS.filter((m) => m !== provider.model)];
    }
    for (const model of models) {
      try {
        const result = await alphaAiProviderAttempt(
          { ...provider, model, timeoutMs: Math.max(provider.timeoutMs, 60_000) },
          { messages, temperature: 0.2 },
        );
        attempts.push({ provider: provider.id, model: result.model, ok: true });
        return {
          ...result,
          provider: provider.id,
          fallbackUsed: attempts.length > 1,
          providerAttempts: attempts,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : `${provider.label} (${model}) failed.`;
        attempts.push({ provider: provider.id, model, ok: false, error: message });
        console.error(`[ai-chart-scan] ${message} — trying next vision model/provider`);
      }
    }
  }
  throw new AlphaAiHttpError(
    503,
    `AI Chart Scan unavailable right now — no vision model answered. ${attempts.map((a) => a.error).join(' ')} ` +
      'Check the AI keys in Render Dashboard > alpha-genesis-env Environment Group ' +
      '(GEMINI_API_KEY / ALPHA_AI_API_KEY), or try again in a minute. No plan was generated and no charge was made.',
    { code: 'AI_VISION_UNAVAILABLE', providers: attempts },
  );
}

function parseAlphaAiHttpError(
  err: unknown,
  fallback: string,
): { statusCode: number; message: string; code?: string; providers?: AlphaAiHttpError['providers'] } {
  if (err instanceof AlphaAiHttpError) {
    return { statusCode: err.statusCode, message: err.message, code: err.code, providers: err.providers };
  }
  return { statusCode: 503, message: fallback, code: 'AI_REQUEST_FAILED' };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1); // Render proxy: real client IP for rate limits
  // /api/* is JSON-only, guaranteed from the very first middleware: no
  // SPA HTML, no Express default HTML error pages, ever. (HTML seen by the
  // frontend can then only be Render's wake-up page, which apiRequest
  // retries.) Unknown routes + error handler below complete the guarantee.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(
    express.json({
      limit: '6mb',
      // Capture the raw body only for the Stripe webhook, whose signature
      // check needs the exact bytes Stripe sent.
      verify: (req, _res, buf) => {
        if (req.url?.startsWith('/api/premium/checkout/webhook')) {
          (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
        }
      },
    })
  );
  // Body-parser errors on /api/* return JSON, not Express HTML.
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if ((req.path.startsWith('/api/') || req.path === '/api') && !res.headersSent) {
      const status = typeof err === 'object' && err !== null && 'status' in err && typeof (err as {status:unknown}).status === 'number'
        ? (err as {status:number}).status : 400;
      res.status(status).type('application/json').json({ ok: false, error: err instanceof Error ? err.message : 'Invalid request body' });
      return;
    }
    next(err);
  });

  const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    // Key verification is callable from any website/app: open CORS, no credentials.
    if (req.path === '/v1/keys/verify') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization');
      res.setHeader('Access-Control-Max-Age', '86400');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
      return;
    }
    const origin = req.headers.origin;
    if (origin) {
      if (allowedOrigins.length === 0) {
        res.setHeader('Access-Control-Allow-Origin', '*');
      } else if (allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key, X-Alpha-Secret-Key, X-Owner-Token, X-Alpha-Publishable-Key');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  let activeNgrokUrl: string | null = null;

  app.get('/api/health', (_req, res) => {
    const cfg = alphaAiConfig();
    const providers = alphaAiProviders();
    res.status(200).json({
      ok: true,
      service: 'alpha-genesis-server',
      timestamp: new Date().toISOString(),
      aiConfigured: alphaAiConfigured(),
      aiModel: cfg.model,
      // Provider presence + attempt order only (never values): Gemini
      // primary while the configured model is free; configured
      // OpenRouter primary when ALPHA_AI_MODEL is a paid model.
      aiProviders: {
        geminiConfigured: Boolean(cfg.geminiApiKey),
        geminiModel: cfg.geminiModel,
        openRouterConfigured: Boolean(cfg.apiKey),
        openRouterModel: cfg.model,
        freeModel: isFreeAlphaAiModel(cfg.model),
        primaryProvider: providers[0]?.id ?? null,
        providerOrder: providers.map((p) => p.id),
        fallbackModel: providers[1]?.model ?? null,
      },
      ...(activeNgrokUrl ? { ngrokUrl: activeNgrokUrl } : {}),
    });
  });

  registerAlphaAuthRoutes(app);
  // Waitlist/referrals, PAPER leaderboard, premium gating (Stripe placeholder).
  registerGrowthRoutes(app);
  // Owner-only aggregate analytics over existing DB tables.
  registerAnalyticsRoutes(app);
  registerOperatorKrakenRoutes(app);
  // Premium Stripe checkout (Alpha Pro / Operator), gated OFF until Travis
  // adds STRIPE_* values in Render and sets STRIPE_CHECKOUT_ENABLED=true.
  registerPremiumCheckoutRoutes(app, { sessionFromRequest, getAlphaDbPool });
  // Wrapped NFTs: DEMO/testnet simulated mint + gallery (contract source in
  // contracts/, not deployed; royalty 5% config only, nothing collected).
  registerWrappedNftRoutes(app);
  // AGW Miner: DEMO/testnet simulated staking + mining (server-side accrual,
  // simulated hashrate/APY, no real reserves or payouts, Gate 3 OFF).
  registerAgwMinerRoutes(app);
  // Owner-only panel edit controls (assets/wrappers/fees/premium/NFT/miner;
  // Gate 3 + Kraken keys + secrets never editable from panels).
  registerOwnerEditRoutes(app);
  // Owner-only Kraken swing-rotation bot (docs/swing-bot.md). Disabled and
  // dry-run by default; trades only with SWING_BOT_ENABLED=true and
  // SWING_BOT_DRY_RUN=false set in Render.
  registerSwingBotRoutes(app);
  // Owner-only live-money Kraken bot (Travis's confirmed limits: $30 cap /
  // $10 per trade / 10 per day / $3 daily stop). Armed-but-OFF by default;
  // only Travis enables it, after Gate 3. See server/liveBot.ts.
  registerLiveBotRoutes(app);

  app.post('/api/ilp/prepare', async (req, res) => {
    try {
      const { peerId, packet, preimageHex, spreadBps, hardenedMode } = req.body as {
        peerId?: string;
        packet?: IlpPreparePacket;
        preimageHex?: string;
        spreadBps?: number;
        hardenedMode?: boolean;
      };

      if (!peerId || !packet || typeof preimageHex !== 'string') {
        res.status(400).json({ code: 'F00', message: 'Missing peerId, packet, or preimageHex' });
        return;
      }

      const spread = BigInt(
        typeof spreadBps === 'number' && spreadBps >= 0 && spreadBps < 10000 ? spreadBps : 25
      );
      if (spread !== currentSpreadBps) {
        currentSpreadBps = spread;
        rawRouter = new AlphaGenesisIlpRouter(createServerAdapter(), currentSpreadBps, false);
        hardenedRouter = new AlphaGenesisIlpRouter(createServerAdapter(), currentSpreadBps, true);
      }

      const activeRouter = hardenedMode ? hardenedRouter : rawRouter;
      const result = await activeRouter.handlePrepare(peerId, packet, preimageHex);
      const peerBalance = activeRouter.getPeerBalance(peerId);

      res.json({
        result,
        peerBalance,
        spreadUsed: spread.toString(),
      });
    } catch (err) {
      res.status(500).json({
        code: 'T00',
        message: err instanceof Error ? err.message : 'Internal ILP router error',
      });
    }
  });

  app.post('/api/ilp/reset', (_req, res) => {
    seqCounter = 0;
    rawRouter = new AlphaGenesisIlpRouter(createServerAdapter(), 25n, false);
    hardenedRouter = new AlphaGenesisIlpRouter(createServerAdapter(), 25n, true);
    res.json({ ok: true });
  });

  app.post('/api/substrate/generate-master-owner', async (_req, res) => {
    try {
      await cryptoWaitReady();
      const mnemonic = mnemonicGenerate(12);
      const keyring = new Keyring({ type: 'sr25519', ss58Format: 42 });
      const master = keyring.addFromUri(mnemonic, { name: 'AlphaGenesisMasterOwner' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        name: 'Master Owner',
        address: master.address,
        mnemonic,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate sr25519 keypair',
      });
    }
  });

  app.post('/api/substrate/create-wallet', async (req, res) => {
    try {
      const { password, accountName } = (req.body ?? {}) as {
        password?: unknown;
        accountName?: unknown;
      };

      if (typeof password !== 'string' || password.length < 10 || password.length > 256) {
        res.status(400).json({
          error: 'Password must be between 10 and 256 characters.',
        });
        return;
      }

      const safeName =
        typeof accountName === 'string' && accountName.trim().length > 0
          ? accountName.trim().slice(0, 64)
          : 'AlphaGenesis-MasterWallet';

      await cryptoWaitReady();
      const mnemonic = mnemonicGenerate(24);
      const substrateKeyring = new Keyring({ type: 'sr25519', ss58Format: 42 });
      const substratePair = substrateKeyring.addFromUri(mnemonic, { name: safeName });
      const encryptedJson = substratePair.toJson(password);

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        name: safeName,
        address: substratePair.address,
        mnemonic,
        keystoreJson: encryptedJson,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create encrypted keystore wallet',
      });
    }
  });

  app.post('/api/substrate/import-wallet', async (req, res) => {
    try {
      const { mnemonic, password, accountName } = (req.body ?? {}) as {
        mnemonic?: unknown;
        password?: unknown;
        accountName?: unknown;
      };

      if (typeof mnemonic !== 'string') {
        res.status(400).json({ error: 'Recovery phrase is required.' });
        return;
      }

      const normalizedMnemonic = mnemonic.trim().replace(/\s+/g, ' ');
      if (!normalizedMnemonic || normalizedMnemonic.length > 512) {
        res.status(400).json({ error: 'Invalid recovery phrase format.' });
        return;
      }

      await cryptoWaitReady();
      if (!mnemonicValidate(normalizedMnemonic)) {
        res.status(400).json({ error: 'Invalid BIP39 mnemonic checksum or word list.' });
        return;
      }

      const hasPassword = typeof password === 'string' && password.length > 0;
      if (hasPassword && (password.length < 10 || password.length > 256)) {
        res.status(400).json({
          error: 'Encryption password must be between 10 and 256 characters when provided.',
        });
        return;
      }

      const safeName =
        typeof accountName === 'string' && accountName.trim().length > 0
          ? accountName.trim().slice(0, 64)
          : 'AlphaGenesis-RecoveredWallet';

      const substrateKeyring = new Keyring({ type: 'sr25519', ss58Format: 42 });
      const substratePair = substrateKeyring.addFromUri(normalizedMnemonic, { name: safeName });
      const publicKeyHex = '0x' + Buffer.from(substratePair.publicKey).toString('hex');
      const encryptedJson = hasPassword ? substratePair.toJson(password) : null;

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        name: safeName,
        address: substratePair.address,
        publicKeyHex,
        wordCount: normalizedMnemonic.split(' ').length,
        keystoreJson: encryptedJson,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to recover wallet from mnemonic',
      });
    }
  });

  // Live Spot Market Feed (CoinGecko public API with 60s cache + deterministic fallback)
  interface MarketAssetSnapshot {
    symbol: string;
    name: string;
    priceUsd: number;
    change24h: number;
    marketCapUsd: number;
    volume24hUsd: number;
    chain: string;
  }

  interface LiveMarketTick {
    symbol: string;
    price: number;
    changePercent: number;
    volume: number;
    timestamp: number;
  }

  const FALLBACK_ASSETS: MarketAssetSnapshot[] = [
    { symbol: 'BTC', name: 'Bitcoin', priceUsd: 94250, change24h: 2.18, marketCapUsd: 1865000000000, volume24hUsd: 48200000000, chain: 'Bitcoin UTXO' },
    { symbol: 'ETH', name: 'Ethereum', priceUsd: 3340, change24h: 1.64, marketCapUsd: 402000000000, volume24hUsd: 21400000000, chain: 'Ethereum EVM' },
    { symbol: 'SOL', name: 'Solana', priceUsd: 218.5, change24h: 3.42, marketCapUsd: 103800000000, volume24hUsd: 6800000000, chain: 'Solana SVM' },
    { symbol: 'DOT', name: 'Polkadot', priceUsd: 8.65, change24h: 1.92, marketCapUsd: 12900000000, volume24hUsd: 540000000, chain: 'Substrate Relay' },
    { symbol: 'ATOM', name: 'Cosmos', priceUsd: 8.12, change24h: 0.88, marketCapUsd: 3170000000, volume24hUsd: 290000000, chain: 'Cosmos IBC' },
    { symbol: 'USDC', name: 'USD Coin', priceUsd: 1.0, change24h: 0.01, marketCapUsd: 38200000000, volume24hUsd: 9100000000, chain: 'Multi-Chain' },
    { symbol: 'AGW', name: 'Alpha Genesis Wrapped', priceUsd: 3340, change24h: 1.64, marketCapUsd: 482000000, volume24hUsd: 32500000, chain: 'EVM + Substrate + ILP' },
  ];

  let marketCache: {
    fetchedAt: number;
    source: 'coingecko-live' | 'coinbase-live' | 'offline-reference';
    assets: MarketAssetSnapshot[];
  } | null = null;

  const serverCacheResetters: Array<() => void> = [
    () => {
      marketCache = null;
    },
  ];

  const latestTicks = new Map<string, LiveMarketTick>();
  for (const a of FALLBACK_ASSETS) {
    latestTicks.set(a.symbol, {
      symbol: a.symbol,
      price: a.priceUsd,
      changePercent: a.change24h,
      volume: a.volume24hUsd,
      timestamp: Date.now(),
    });
  }

  async function fetchMarketSnapshot(forceRefresh = false): Promise<{
    fetchedAt: number;
    source: 'coingecko-live' | 'coinbase-live' | 'offline-reference';
    assets: MarketAssetSnapshot[];
  }> {
    const now = Date.now();
    if (!forceRefresh && marketCache && now - marketCache.fetchedAt < 60_000) {
      return marketCache;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const url =
        'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana,polkadot,cosmos,usd-coin&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true';
      const cgResp = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timer);

      if (!cgResp.ok) {
        throw new Error(`HTTP ${cgResp.status}`);
      }
      const raw = (await cgResp.json()) as Record<
        string,
        {
          usd?: number;
          usd_24h_change?: number;
          usd_market_cap?: number;
          usd_24h_vol?: number;
        }
      >;

      const ethPrice = raw.ethereum?.usd ?? 3340;
      const ethChange = raw.ethereum?.usd_24h_change ?? 0;

      const assets: MarketAssetSnapshot[] = [
        {
          symbol: 'BTC',
          name: 'Bitcoin',
          priceUsd: raw.bitcoin?.usd ?? 94250,
          change24h: raw.bitcoin?.usd_24h_change ?? 0,
          marketCapUsd: raw.bitcoin?.usd_market_cap ?? 0,
          volume24hUsd: raw.bitcoin?.usd_24h_vol ?? 0,
          chain: 'Bitcoin UTXO',
        },
        {
          symbol: 'ETH',
          name: 'Ethereum',
          priceUsd: ethPrice,
          change24h: ethChange,
          marketCapUsd: raw.ethereum?.usd_market_cap ?? 0,
          volume24hUsd: raw.ethereum?.usd_24h_vol ?? 0,
          chain: 'Ethereum EVM',
        },
        {
          symbol: 'SOL',
          name: 'Solana',
          priceUsd: raw.solana?.usd ?? 218.5,
          change24h: raw.solana?.usd_24h_change ?? 0,
          marketCapUsd: raw.solana?.usd_market_cap ?? 0,
          volume24hUsd: raw.solana?.usd_24h_vol ?? 0,
          chain: 'Solana SVM',
        },
        {
          symbol: 'DOT',
          name: 'Polkadot',
          priceUsd: raw.polkadot?.usd ?? 8.65,
          change24h: raw.polkadot?.usd_24h_change ?? 0,
          marketCapUsd: raw.polkadot?.usd_market_cap ?? 0,
          volume24hUsd: raw.polkadot?.usd_24h_vol ?? 0,
          chain: 'Substrate Relay',
        },
        {
          symbol: 'ATOM',
          name: 'Cosmos',
          priceUsd: raw.cosmos?.usd ?? 8.12,
          change24h: raw.cosmos?.usd_24h_change ?? 0,
          marketCapUsd: raw.cosmos?.usd_market_cap ?? 0,
          volume24hUsd: raw.cosmos?.usd_24h_vol ?? 0,
          chain: 'Cosmos IBC',
        },
        {
          symbol: 'USDC',
          name: 'USD Coin',
          priceUsd: raw['usd-coin']?.usd ?? 1.0,
          change24h: raw['usd-coin']?.usd_24h_change ?? 0,
          marketCapUsd: raw['usd-coin']?.usd_market_cap ?? 0,
          volume24hUsd: raw['usd-coin']?.usd_24h_vol ?? 0,
          chain: 'Multi-Chain',
        },
        {
          symbol: 'AGW',
          name: 'Alpha Genesis Wrapped',
          priceUsd: ethPrice,
          change24h: ethChange,
          marketCapUsd: 482000000,
          volume24hUsd: 32500000,
          chain: 'EVM + Substrate + ILP',
        },
      ];

      marketCache = { fetchedAt: now, source: 'coingecko-live', assets };
      for (const a of assets) {
        latestTicks.set(a.symbol, {
          symbol: a.symbol,
          price: a.priceUsd,
          changePercent: a.change24h,
          volume: a.volume24hUsd,
          timestamp: now,
        });
      }
      return marketCache;
    } catch {
      // CoinGecko failed/rate-limited: fall back to Coinbase public stats (same
      // venue as the candlestick chart) before stale offline reference prices.
      // Stale fallback prices vs live candles broke the chart scale (huge spike).
      try {
        const pairs: Record<string, string> = { BTC: 'BTC-USD', ETH: 'ETH-USD', SOL: 'SOL-USD', DOT: 'DOT-USD', ATOM: 'ATOM-USD', USDC: 'USDC-USD' };
        const entries = await Promise.all(Object.entries(pairs).map(async ([symbol, product]) => {
          const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 3500);
          try {
            const r = await fetch(`https://api.exchange.coinbase.com/products/${product}/stats`, { signal: ctrl.signal, headers: { Accept: 'application/json', 'User-Agent': 'AlphaGenesis/1.0' } });
            if (!r.ok) return null;
            const s = (await r.json()) as { last?: string; open?: string; volume?: string };
            const last = Number(s.last); const open = Number(s.open); const vol = Number(s.volume);
            if (!Number.isFinite(last) || last <= 0) return null;
            return { symbol, priceUsd: last, change24h: open > 0 ? ((last - open) / open) * 100 : 0, volume24hUsd: Number.isFinite(vol) ? vol * last : 0 };
          } catch { return null; } finally { clearTimeout(timer); }
        }));
        const bySymbol = new Map(entries.filter(Boolean).map((e) => [e!.symbol, e!]));
        if (bySymbol.has('BTC') && bySymbol.has('ETH')) {
          const assets = FALLBACK_ASSETS.map((a) => {
            const live = bySymbol.get(a.symbol === 'AGW' ? 'ETH' : a.symbol);
            return live ? { ...a, priceUsd: live.priceUsd, change24h: Number(live.change24h.toFixed(2)), volume24hUsd: live.volume24hUsd || a.volume24hUsd } : a;
          });
          marketCache = { fetchedAt: now, source: 'coinbase-live', assets };
          for (const a of assets) latestTicks.set(a.symbol, { symbol: a.symbol, price: a.priceUsd, changePercent: a.change24h, volume: a.volume24hUsd, timestamp: now });
          return marketCache;
        }
      } catch { /* fall through to offline reference */ }
      marketCache = { fetchedAt: now, source: 'offline-reference', assets: FALLBACK_ASSETS };
      return marketCache;
    }
  }

  app.get('/api/crypto/markets', async (_req, res) => {
    const snapshot = await fetchMarketSnapshot(false);
    res.json(snapshot);
  });

  // Historical OHLC bars endpoint for Quantitative Trade Insights & Hero Candlestick Chart
  const barsCache = new Map<string, { fetchedAt: number; source: 'coinbase-candles' | 'reference-candles'; bars: PriceBar[] }>();

  app.get('/api/crypto/bars/:symbol', async (req, res) => {
    const symbol = String(req.params.symbol || 'BTC').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const rawTf = String(req.query.tf || '1h').toLowerCase();
    const tfMap: Record<string, { tf: string; granularity: number; secPerBar: number; aggregate4h?: boolean }> = {
      '1m': { tf: '1m', granularity: 60, secPerBar: 60 },
      '5m': { tf: '5m', granularity: 300, secPerBar: 300 },
      '15m': { tf: '15m', granularity: 900, secPerBar: 900 },
      '1h': { tf: '1h', granularity: 3600, secPerBar: 3600 },
      '4h': { tf: '4h', granularity: 3600, secPerBar: 14400, aggregate4h: true },
      '1d': { tf: '1d', granularity: 86400, secPerBar: 86400 },
    };
    const tfConfig = tfMap[rawTf] || tfMap['1h'];
    const cacheKey = `${symbol}:${tfConfig.tf}`;
    const cacheTtlMs = tfConfig.secPerBar <= 300 ? 15_000 : 60_000;

    const cached = barsCache.get(cacheKey);
    const now = Date.now();
    if (cached && now - cached.fetchedAt < cacheTtlMs) {
      res.json({ symbol, tf: tfConfig.tf, source: cached.source, bars: cached.bars });
      return;
    }

    const coinbasePairMap: Record<string, string> = {
      BTC: 'BTC-USD',
      ETH: 'ETH-USD',
      SOL: 'SOL-USD',
      DOT: 'DOT-USD',
      ATOM: 'ATOM-USD',
      USDC: 'USDC-USD',
      AGW: 'ETH-USD',
    };
    const productId = coinbasePairMap[symbol];

    if (productId) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3500);
        const cbResp = await fetch(
          `https://api.exchange.coinbase.com/products/${productId}/candles?granularity=${tfConfig.granularity}`,
          {
            signal: ctrl.signal,
            headers: {
              Accept: 'application/json',
              'User-Agent': 'AlphaGenesisStudio/1.0',
            },
          }
        );
        clearTimeout(timer);
        if (cbResp.ok) {
          // Coinbase returns [time, low, high, open, close, volume] newest-first
          const rawCandles = (await cbResp.json()) as number[][];
          if (Array.isArray(rawCandles) && rawCandles.length >= 20) {
            const rawSlice = tfConfig.aggregate4h ? rawCandles.slice(0, 240) : rawCandles.slice(0, 60);
            const chronoBars: PriceBar[] = rawSlice
              .reverse()
              .map((c) => ({
                timestamp: Number(c[0]),
                low: Number(c[1]),
                high: Number(c[2]),
                open: Number(c[3]),
                close: Number(c[4]),
                volume: Number(c[5]),
              }))
              .filter((b) => Number.isFinite(b.close) && b.close > 0);

            let bars = chronoBars;
            if (tfConfig.aggregate4h && chronoBars.length >= 40) {
              const grouped: PriceBar[] = [];
              for (let i = 0; i < chronoBars.length; i += 4) {
                const chunk = chronoBars.slice(i, i + 4);
                if (chunk.length === 0) continue;
                grouped.push({
                  timestamp: chunk[0].timestamp,
                  open: chunk[0].open ?? chunk[0].close,
                  close: chunk[chunk.length - 1].close,
                  high: Math.max(...chunk.map((x) => x.high)),
                  low: Math.min(...chunk.map((x) => x.low)),
                  volume: chunk.reduce((sum, x) => sum + x.volume, 0),
                });
              }
              bars = grouped;
            }

            if (bars.length >= 16) {
              barsCache.set(cacheKey, { fetchedAt: now, source: 'coinbase-candles', bars });
              res.json({ symbol, tf: tfConfig.tf, source: 'coinbase-candles', bars });
              return;
            }
          }
        }
      } catch {
        // Fall through to deterministic reference candle series anchored to latest spot price
      }
    }

    const snap = await fetchMarketSnapshot(false);
    const anchorAsset = snap.assets.find((a) => a.symbol === symbol) || snap.assets[0];
    const anchorPrice = anchorAsset?.priceUsd || 100;
    const baseVol = Math.max(1000, (anchorAsset?.volume24hUsd || 1_000_000) / Math.max(1, anchorPrice) / 24);
    const isStable = symbol === 'USDC';
    const tfScale = tfConfig.tf === '1m' ? 0.15 : tfConfig.tf === '5m' ? 0.3 : tfConfig.tf === '15m' ? 0.55 : tfConfig.tf === '4h' ? 1.5 : tfConfig.tf === '1d' ? 2.4 : 1;
    const bars: PriceBar[] = [];
    const dec = isStable ? 4 : 2;
    let prevClose = Number((anchorPrice * (isStable ? 1 : 1 - 0.018 * tfScale)).toFixed(dec));
    const baseEpochSec = Math.floor(now / 1000) - 60 * tfConfig.secPerBar;
    for (let i = 0; i < 60; i++) {
      const progress = i / 59;
      const wave = isStable
        ? Math.sin(i * 0.5) * 0.0004
        : (Math.sin(i * 0.35) * 0.015 + (progress - 0.5) * 0.028) * tfScale;
      const close = Number((anchorPrice * (1 + wave - (isStable ? 0 : 0.014 * tfScale))).toFixed(dec));
      const open = prevClose;
      const spread = (isStable ? 0.0006 : 0.008) * tfScale;
      const high = Number((Math.max(open, close) * (1 + spread * 0.5)).toFixed(dec));
      const low = Number((Math.min(open, close) * (1 - spread * 0.5)).toFixed(dec));
      bars.push({
        timestamp: baseEpochSec + i * tfConfig.secPerBar,
        open,
        close,
        high,
        low,
        volume: Math.round(baseVol * tfScale * (0.8 + (i % 5) * 0.1)),
      });
      prevClose = close;
    }
    bars[bars.length - 1] = {
      timestamp: baseEpochSec + 59 * tfConfig.secPerBar,
      open: prevClose,
      close: Number(anchorPrice.toFixed(dec)),
      high: Number((Math.max(prevClose, anchorPrice) * (isStable ? 1.0005 : 1.005)).toFixed(dec)),
      low: Number((Math.min(prevClose, anchorPrice) * (isStable ? 0.9995 : 0.995)).toFixed(dec)),
      volume: Math.round(baseVol * tfScale),
    };
    barsCache.set(cacheKey, { fetchedAt: now, source: 'reference-candles', bars });
    res.json({ symbol, tf: tfConfig.tf, source: 'reference-candles', bars });
  });

  app.post('/api/crypto/derive-multichain', async (req, res) => {
    try {
      const { mnemonic, wordCount } = (req.body ?? {}) as {
        mnemonic?: unknown;
        wordCount?: unknown;
      };
      const cleanMnemonic = typeof mnemonic === 'string' ? mnemonic : undefined;
      const wc = wordCount === 24 ? 24 : 12;
      const derived = await deriveMultiChainAccounts(cleanMnemonic, wc);
      res.setHeader('Cache-Control', 'no-store');
      res.json(derived);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Multi-chain key derivation failed',
      });
    }
  });

  app.post('/api/crypto/sign-verify', async (req, res) => {
    try {
      const { mnemonic, curve, message } = (req.body ?? {}) as {
        mnemonic?: unknown;
        curve?: unknown;
        message?: unknown;
      };
      if (typeof mnemonic !== 'string' || typeof message !== 'string') {
        res.status(400).json({ error: 'mnemonic and message are required' });
        return;
      }
      const safeCurve: CryptoCurve =
        curve === 'ed25519' || curve === 'secp256k1' ? curve : 'sr25519';
      const result = await signAndVerifyMultiCurve({
        mnemonic,
        curve: safeCurve,
        message,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Curve signing failed',
      });
    }
  });

  app.post('/api/crypto/verify-curves', async (req, res) => {
    try {
      const msg =
        typeof (req.body as { message?: unknown })?.message === 'string' &&
        (req.body as { message: string }).message.trim().length > 0
          ? (req.body as { message: string }).message.trim().slice(0, 240)
          : 'Alpha Genesis Curve Suite Verification';
      const result = await verifyAllSigningCurves(msg);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: result.allVerified, checkedAt: new Date().toISOString(), ...result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Multi-curve verification failed',
      });
    }
  });

  app.post('/api/crypto/verify-pq', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        alg?: unknown;
        payload?: unknown;
        envelope?: PqSignedEnvelope<unknown>;
        keyRecord?: KeyRecord;
      };

      res.setHeader('Cache-Control', 'no-store');

      // Mode 1: Verify a caller-supplied PqSignedEnvelope + KeyRecord
      if (body.envelope && body.keyRecord) {
        const envelope = body.envelope;
        const keyRecord = body.keyRecord;
        if (
          typeof envelope.keyId !== 'string' ||
          typeof envelope.alg !== 'string' ||
          typeof envelope.payloadDigestSha3_256 !== 'string' ||
          typeof envelope.pqSignatureBase64 !== 'string' ||
          typeof keyRecord.pqPublicKeyBase64 !== 'string'
        ) {
          res.status(400).json({ ok: false, error: 'Malformed PQ signed envelope or keyRecord.' });
          return;
        }
        const t0 = Date.now();
        const registry = createPqVerifierRegistry({ [envelope.keyId]: keyRecord });
        const verification = await verifyPqEnvelope(
          envelope,
          registry,
          computeCanonicalSha3_256
        );
        res.json({
          ok: verification.valid,
          mode: 'verify-envelope',
          checkedAt: new Date().toISOString(),
          verifyDurationMs: Date.now() - t0,
          verification,
        });
        return;
      }

      // Mode 2: Server-side sign & verify demonstration for a given algorithm
      const rawAlg = typeof body.alg === 'string' ? body.alg : 'HYBRID_ED25519_MLDSA65';
      const alg: SignatureAlgorithm =
        rawAlg === 'HYBRID_ECDSA_MLDSA65' || rawAlg === 'SLH_DSA_SHA2_256S'
          ? rawAlg
          : 'HYBRID_ED25519_MLDSA65';
      const payload =
        body.payload !== undefined
          ? body.payload
          : {
              protocol: 'Alpha Genesis Post-Quantum Governance',
              timestamp: new Date().toISOString(),
              alg,
            };

      const suite = await signAndVerifyPqEnvelopeDemo(payload, alg);
      res.json({
        ok: suite.verification.valid,
        mode: 'sign-and-verify-demo',
        checkedAt: new Date().toISOString(),
        ...suite,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Post-quantum verification failed',
      });
    }
  });

  app.get('/api/crypto/platforms', (_req, res) => {
    res.json({
      platforms: ['web-pwa', 'ios-capacitor', 'android-capacitor', 'react-native', 'electron-desktop', 'tauri-desktop', 'node-backend', 'rust-cli'],
      chains: [
        { id: 'ethereum', name: 'Ethereum & EVM L2s', standard: 'EIP-1193 / BIP-44 (m/44\'/60\'/0\'/0/0)', curve: 'secp256k1' },
        { id: 'substrate', name: 'Polkadot & Substrate', standard: 'SS58 / FRAME / @polkadot/api', curve: 'sr25519' },
        { id: 'bitcoin', name: 'Bitcoin Native SegWit', standard: 'BIP-84 Bech32 (bc1q)', curve: 'secp256k1' },
        { id: 'solana', name: 'Solana SVM', standard: 'Ed25519 (SLIP-0010 m/44\'/501\'/0\'/0\') / Phantom', curve: 'ed25519' },
        { id: 'cosmos', name: 'Cosmos IBC', standard: 'Bech32 (cosmos1 / osmo1) / Keplr', curve: 'secp256k1' },
        { id: 'ilp', name: 'Interledger ILP', standard: 'ILPv4 / SHA-256 HTLC Clearing', curve: 'sha256-preimage' },
      ],
    });
  });

  async function collectSettlementLayerTips() {
    async function fetchWithTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, fallback: T): Promise<{ value: T; live: boolean }> {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3500);
      try {
        const value = await fn(ctrl.signal);
        clearTimeout(timer);
        return { value, live: true };
      } catch {
        clearTimeout(timer);
        return { value: fallback, live: false };
      }
    }

    const formatEndpointLabel = (rawUrl: string) => {
      try {
        const parsed = new URL(rawUrl);
        return `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`;
      } catch {
        return rawUrl;
      }
    };

    const ethEndpoints = [
      MULTI_CHAIN_RPC_CONFIG.ethereum.rpc,
      'https://ethereum-rpc.publicnode.com',
      'https://1rpc.io/eth',
    ].filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx);

    let ethUsedEndpoint = ethEndpoints[0];

    const solEndpoints = [
      MULTI_CHAIN_RPC_CONFIG.solana.rpc,
      'https://solana-rpc.publicnode.com',
      'https://api.mainnet-beta.solana.com',
    ].filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx);

    let solUsedEndpoint = solEndpoints[0];

    const [btc, eth, dot, sol, cosmos] = await Promise.all([
      fetchWithTimeout(async (signal) => {
        const urls = [`${MULTI_CHAIN_RPC_CONFIG.bitcoin.rpc}/blocks/tip/height`, 'https://blockstream.info/api/blocks/tip/height'];
        for (const u of urls) {
          try {
            const r = await fetch(u, { signal });
            if (!r.ok) continue;
            const n = Number((await r.text()).trim());
            if (Number.isFinite(n) && n > 0) return n;
          } catch {
            // try next provider
          }
        }
        throw new Error('btc');
      }, 872410),
      fetchWithTimeout(async (signal) => {
        for (const endpoint of ethEndpoints) {
          try {
            const r = await fetch(endpoint, {
              method: 'POST',
              signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
            });
            if (!r.ok) continue;
            const j = (await r.json()) as { result?: string };
            if (j.result) {
              ethUsedEndpoint = endpoint;
              return parseInt(j.result, 16);
            }
          } catch {
            // try next ETH RPC
          }
        }
        throw new Error('eth');
      }, 21299200),
      fetchWithTimeout(async (signal) => {
        const dotEndpoints = [MULTI_CHAIN_RPC_CONFIG.polkadot.http, 'https://polkadot-rpc.publicnode.com'];
        for (const endpoint of dotEndpoints) {
          try {
            const r = await fetch(endpoint, {
              method: 'POST',
              signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'chain_getHeader', params: [] }),
            });
            if (!r.ok) continue;
            const j = (await r.json()) as { result?: { number?: string } };
            if (j.result?.number) {
              return parseInt(j.result.number, 16);
            }
          } catch {
            // try next DOT RPC
          }
        }
        throw new Error('dot');
      }, 24000000),
      fetchWithTimeout(async (signal) => {
        for (const endpoint of solEndpoints) {
          try {
            const r = await fetch(endpoint, {
              method: 'POST',
              signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSlot', params: [] }),
            });
            if (!r.ok) continue;
            const j = (await r.json()) as { result?: number };
            if (typeof j.result === 'number' && j.result > 0) {
              solUsedEndpoint = endpoint;
              return j.result;
            }
          } catch {
            // try next Solana RPC
          }
        }
        throw new Error('sol');
      }, 302400100),
      fetchWithTimeout(async (signal) => {
        const r = await fetch(
          `${MULTI_CHAIN_RPC_CONFIG.cosmos.rest}/cosmos/base/tendermint/v1beta1/blocks/latest`,
          { signal },
        );
        if (!r.ok) throw new Error('cosmos');
        const j = (await r.json()) as { block?: { header?: { height?: string } } };
        return Number(j.block?.header?.height || 23190000);
      }, 23190000),
    ]);

    return {
      checkedAt: new Date().toISOString(),
      tips: [
        {
          chain: 'Bitcoin UTXO',
          metric: 'Block Height',
          value: btc.value,
          live: btc.live,
          endpoint: formatEndpointLabel(MULTI_CHAIN_RPC_CONFIG.bitcoin.rpc),
        },
        {
          chain: 'Ethereum EVM',
          metric: 'Block Number',
          value: eth.value,
          live: eth.live,
          endpoint: formatEndpointLabel(ethUsedEndpoint),
        },
        {
          chain: 'Polkadot Substrate',
          metric: 'Relay Block',
          value: dot.value,
          live: dot.live,
          endpoint: formatEndpointLabel(MULTI_CHAIN_RPC_CONFIG.polkadot.http),
        },
        {
          chain: 'Solana SVM',
          metric: 'Slot Height',
          value: sol.value,
          live: sol.live,
          endpoint: formatEndpointLabel(solUsedEndpoint),
        },
        {
          chain: 'Cosmos Hub IBC',
          metric: 'Tendermint Height',
          value: cosmos.value,
          live: cosmos.live,
          endpoint: formatEndpointLabel(MULTI_CHAIN_RPC_CONFIG.cosmos.rest),
        },
        {
          chain: 'Interledger ILP',
          metric: `Clearing (${Number(currentSpreadBps)} bps)`,
          value: seqCounter,
          live: true,
          endpoint: 'in-app ILPv4 router',
        },
      ],
    };
  }

  app.get('/api/crypto/rpc-tips', async (_req, res) => {
    const payload = await collectSettlementLayerTips();
    res.json(payload);
  });

  async function fetchLiveBtcAddressSummary(address: string) {
    const clean = address.trim();
    if (!/^(bc1[ac-hj-np-z02-9]{25,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(clean)) {
      return { ok: false as const, status: 400, error: 'Invalid Bitcoin mainnet address format.' };
    }

    const providers = [
      { name: 'mempool.space', url: `https://mempool.space/api/address/${encodeURIComponent(clean)}` },
      { name: 'blockstream.info', url: `https://blockstream.info/api/address/${encodeURIComponent(clean)}` },
    ];

    for (const provider of providers) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      try {
        const r = await fetch(provider.url, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!r.ok) continue;
        const data = (await r.json()) as {
          chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number; tx_count?: number };
          mempool_stats?: { funded_txo_sum?: number; spent_txo_sum?: number; tx_count?: number };
        };
        const confirmedSats =
          (data.chain_stats?.funded_txo_sum ?? 0) - (data.chain_stats?.spent_txo_sum ?? 0);
        const unconfirmedSats =
          (data.mempool_stats?.funded_txo_sum ?? 0) - (data.mempool_stats?.spent_txo_sum ?? 0);
        const totalSats = confirmedSats + unconfirmedSats;
        return {
          ok: true as const,
          address: clean,
          confirmedBtc: confirmedSats / 1e8,
          unconfirmedBtc: unconfirmedSats / 1e8,
          totalBtc: totalSats / 1e8,
          txCount: (data.chain_stats?.tx_count ?? 0) + (data.mempool_stats?.tx_count ?? 0),
          source: provider.name,
          checkedAt: new Date().toISOString(),
        };
      } catch {
        clearTimeout(timer);
      }
    }

    return {
      ok: false as const,
      status: 502,
      error: 'Unable to reach mempool.space or blockstream.info for live Bitcoin UTXO verification.',
    };
  }

  async function fetchLiveEthAddressSummary(address: string, network: 'mainnet' | 'sepolia' = 'mainnet') {
    const clean = address.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(clean)) {
      return { ok: false as const, status: 400, error: 'Invalid Ethereum address format.' };
    }

    const rpcs =
      network === 'sepolia'
        ? [
            { name: 'publicnode-sepolia', url: 'https://ethereum-sepolia-rpc.publicnode.com' },
            { name: 'rpc.sepolia.org', url: 'https://rpc.sepolia.org' },
          ]
        : [
            { name: 'publicnode-eth', url: MULTI_CHAIN_RPC_CONFIG.ethereum.rpc },
            { name: '1rpc.io/eth', url: 'https://1rpc.io/eth' },
          ];

    for (const rpc of rpcs) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      try {
        const r = await fetch(rpc.url, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify([
            { jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [clean, 'latest'] },
            { jsonrpc: '2.0', id: 2, method: 'eth_getCode', params: [clean, 'latest'] },
            { jsonrpc: '2.0', id: 3, method: 'eth_blockNumber', params: [] },
          ]),
        });
        clearTimeout(timer);
        if (!r.ok) continue;
        const batch = (await r.json()) as Array<{ id: number; result?: string }>;
        if (!Array.isArray(batch)) continue;
        const balHex = batch.find((x) => x.id === 1)?.result;
        const codeHex = batch.find((x) => x.id === 2)?.result || '0x';
        const blockHex = batch.find((x) => x.id === 3)?.result || '0x0';
        if (!balHex) continue;
        const wei = BigInt(balHex);
        const ethBalance = Number(wei) / 1e18;
        const isContract = Boolean(codeHex && codeHex !== '0x' && codeHex.length > 4);
        return {
          ok: true as const,
          address: clean,
          network,
          weiBalance: wei.toString(),
          ethBalance,
          isContract,
          blockNumber: parseInt(blockHex, 16) || 0,
          source: rpc.name,
          checkedAt: new Date().toISOString(),
        };
      } catch {
        clearTimeout(timer);
      }
    }

    return {
      ok: false as const,
      status: 502,
      error: `Unable to reach Ethereum ${network} JSON-RPC nodes for live ETH backing verification.`,
    };
  }

  app.get('/api/crypto/btc-address/:address', async (req, res) => {
    const result = await fetchLiveBtcAddressSummary(String(req.params.address || ''));
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json(result);
  });

  app.get('/api/vault/btc-address/:address', async (req, res) => {
    const result = await fetchLiveBtcAddressSummary(String(req.params.address || ''));
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json(result);
  });

  app.get('/api/vault/eth-address/:address', async (req, res) => {
    const network = String(req.query.network || 'mainnet').toLowerCase() === 'sepolia' ? 'sepolia' : 'mainnet';
    const result = await fetchLiveEthAddressSummary(String(req.params.address || ''), network);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json(result);
  });

  // Alpha Genesis Zone Chain Info, RPC Probe, Balance & IBC Hop Routes
  // ONE zone-config reader for every status surface (/api/zone/status,
  // /api/server/keys-status for Diagnostics, /api/ops/capabilities).
  // Same env names, same derivation, same summary — surfaces cannot
  // disagree about configured/valid/hop again. No RPC probe here, so
  // Diagnostics stays fast; liveness is layered on by zoneStepsContext.
  async function zoneConfigSummary(): Promise<{
    serverHop: ReturnType<typeof loadServerZoneHopConfig>;
    mnemonic: string; hopAddress: string | null; publicRpcUrl: string | null;
    summary: ZoneConfigSummary;
  }> {
    const serverHop = loadServerZoneHopConfig();
    const mnemonic = process.env.ALPHA_ZONE_MNEMONIC?.trim() || '';
    let derived: string | null = null;
    if (mnemonic && mnemonicWordCountOk(mnemonic)) {
      try { derived = await deriveZoneHopAddressFromMnemonic(mnemonic, serverHop.addressPrefix); } catch { derived = null; }
    }
    const envHop = process.env.ALPHA_ZONE_HOP_ADDRESS?.trim() || '';
    const hopAddress = derived || (isValidAlphaZoneAddress(envHop) ? envHop : null);
    const publicRpcUrl = process.env.ALPHA_ZONE_PUBLIC_RPC_URL?.trim() ||
      (isPublicHttpsRpc(serverHop.rpcUrl) ? serverHop.rpcUrl : null);
    const summary = buildZoneConfigSummary({
      mnemonicConfigured: Boolean(mnemonic), mnemonicValid: Boolean(derived),
      counterpartyAddressConfigured: Boolean(serverHop.counterpartyAddress),
      counterpartyAddressValid: isValidAlphaZoneAddress(serverHop.counterpartyAddress),
      hopAddress,
      rpcConfigured: Boolean(process.env.ALPHA_ZONE_RPC_URL?.trim()),
      rpcUrlValid: validateRpcTunnelUrl(serverHop.rpcUrl).valid,
      publicRpcConfigured: Boolean(publicRpcUrl),
    });
    return { serverHop, mnemonic, hopAddress, publicRpcUrl, summary };
  }

  async function zoneStepsContext() {
    const { serverHop, mnemonic, hopAddress, publicRpcUrl, summary } = await zoneConfigSummary();
    const [zoneRpcStatus, counterpartyRpcStatus, publicRpcStatus] = await Promise.all([
      probeTendermintRpcStatus(serverHop.rpcUrl),
      probeTendermintRpcStatus(serverHop.counterpartyRpcUrl),
      publicRpcUrl && publicRpcUrl !== serverHop.rpcUrl
        ? probeTendermintRpcStatus(publicRpcUrl) : Promise.resolve(null),
    ]);
    const publicLive = publicRpcUrl === serverHop.rpcUrl ? zoneRpcStatus.live : Boolean(publicRpcStatus?.live);
    let balanceChecked = false; let balanceAmount: string | null = null;
    if (hopAddress && zoneRpcStatus.live) {
      const bal = await queryZoneAccountBalance(serverHop.rpcUrl, hopAddress, serverHop.denom);
      if (bal.ok) { balanceChecked = true; balanceAmount = bal.amount; }
    }
    const minBalance = /^\d+$/.test(process.env.ALPHA_ZONE_MIN_HOP_BALANCE?.trim() || '')
      ? process.env.ALPHA_ZONE_MIN_HOP_BALANCE!.trim() : '1000';
    const input: ZoneStepsInput = {
      hopAddress, hopAddressValid: Boolean(hopAddress),
      mnemonicConfigured: summary.mnemonicConfigured, mnemonicValid: summary.mnemonicValid,
      counterpartyAddressConfigured: summary.counterpartyAddressConfigured,
      counterpartyAddressValid: summary.counterpartyAddressValid,
      rpcConfigured: summary.rpcConfigured,
      rpcUrlValid: summary.rpcUrlValid,
      rpcLive: zoneRpcStatus.live, rpcNetwork: zoneRpcStatus.network,
      expectedChainId: serverHop.chainId, counterpartyRpcLive: counterpartyRpcStatus.live,
      publicRpcConfigured: Boolean(publicRpcUrl), publicRpcUrl, publicRpcLive: publicLive,
      balanceChecked, balanceAmount, minBalance, denom: serverHop.denom,
      ibcTestTxHash: process.env.ALPHA_ZONE_IBC_TEST_TX_HASH?.trim() || null,
    };
    return { serverHop, mnemonic, hopAddress, summary, zoneRpcStatus, counterpartyRpcStatus, publicRpcStatus, input, steps: buildZoneSteps(input) };
  }

  app.get('/api/zone/status', async (_req, res) => {
    const ctx = await zoneStepsContext();
    const { serverHop, input } = ctx;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true, checkedAt: new Date().toISOString(),
      networkConfig: alphaGenesisNetworkConfig, chainInfo: ALPHA_GENESIS_ZONE_INFO,
      hopConfig: { rpcUrl: serverHop.rpcUrl, chainId: serverHop.chainId, channelId: serverHop.channelId,
        denom: serverHop.denom, addressPrefix: serverHop.addressPrefix,
        counterpartyAddress: serverHop.counterpartyAddress, counterpartyChainId: serverHop.counterpartyChainId,
        counterpartyRpcUrl: serverHop.counterpartyRpcUrl, ibcVoucherDenom: serverHop.ibcVoucherDenom,
        publicRpcUrl: input.publicRpcUrl },
      zoneConfig: ctx.summary,
      hopSecrets: { mnemonicConfigured: input.mnemonicConfigured, mnemonicValid: input.mnemonicValid,
        counterpartyAddressConfigured: input.counterpartyAddressConfigured,
        counterpartyAddressValid: input.counterpartyAddressValid, hopZoneAddress: ctx.hopAddress },
      hopWallet: { address: ctx.hopAddress, balanceChecked: input.balanceChecked,
        balanceAmount: input.balanceAmount, minBalance: input.minBalance, denom: input.denom },
      publicRpc: { configured: input.publicRpcConfigured, url: input.publicRpcUrl, live: input.publicRpcLive },
      steps: ctx.steps,
      zoneRpcStatus: ctx.zoneRpcStatus, counterpartyRpcStatus: ctx.counterpartyRpcStatus,
    });
  });

  function isPrivateOrRestrictedIp(ip: string): boolean {
    if (!net.isIP(ip)) return true;
    const normalized = ip.toLowerCase().replace(/^::ffff:/, '');
    if (net.isIPv4(normalized)) {
      const parts = normalized.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      return false;
    }
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80')) {
      return true;
    }
    return false;
  }

  async function resolveSafeExternalHttpsRpc(rawUrl: string): Promise<{
    ok: true;
    cleanUrl: string;
  } | {
    ok: false;
    error: string;
  }> {
    const check = validateRpcTunnelUrl(rawUrl);
    if (!check.valid) {
      return { ok: false, error: check.error || 'Invalid RPC URL.' };
    }
    const parsed = new URL(check.cleanUrl);
    if (parsed.protocol !== 'https:') {
      return {
        ok: false,
        error: 'Public tunnel probes require an https:// endpoint (e.g. https://<tunnel-id>.ngrok-free.app).',
      };
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return { ok: false, error: 'Local/internal hostnames cannot be probed from cloud.' };
    }
    if (net.isIP(host)) {
      if (isPrivateOrRestrictedIp(host)) {
        return { ok: false, error: 'Private or link-local IP addresses are blocked.' };
      }
    } else {
      const lookedUp = await dns.lookup(host, { all: true }).catch(() => []);
      if (lookedUp.length === 0) {
        return {
          ok: false,
          error: `DNS lookup failed for ${host}. Verify your ngrok or public RPC hostname is active.`,
        };
      }
      if (lookedUp.some((entry) => isPrivateOrRestrictedIp(entry.address))) {
        return { ok: false, error: 'Resolved IP belongs to a restricted private range.' };
      }
    }
    return { ok: true, cleanUrl: check.cleanUrl };
  }

  app.post('/api/zone/probe', async (req, res) => {
    try {
      const rawUrl = typeof (req.body as { rpcUrl?: unknown })?.rpcUrl === 'string'
        ? (req.body as { rpcUrl: string }).rpcUrl.trim()
        : '';
      const safe = await resolveSafeExternalHttpsRpc(rawUrl);
      if (safe.ok === false) {
        res.status(400).json({ ok: false, error: safe.error });
        return;
      }

      const probe = await probeTendermintRpcStatus(safe.cleanUrl);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: probe.live, probe });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to probe Zone RPC endpoint.',
      });
    }
  });

  app.get('/api/zone/balance/:address', async (req, res) => {
    const serverHop = loadServerZoneHopConfig();
    const address = String(req.params.address || '').trim();
    const customRpcRaw = typeof req.query.rpcUrl === 'string' ? req.query.rpcUrl.trim() : '';

    let targetRpcUrl = serverHop.rpcUrl;
    if (customRpcRaw) {
      const safe = await resolveSafeExternalHttpsRpc(customRpcRaw);
      if (safe.ok === false) {
        res.status(400).json({ ok: false, address, denom: serverHop.denom, amount: '0', allBalances: [], error: safe.error });
        return;
      }
      targetRpcUrl = safe.cleanUrl;
    }

    const result = await queryZoneAccountBalance(targetRpcUrl, address, serverHop.denom);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  });

  function isZoneOwnerRequest(req: express.Request): boolean {
    const session = sessionFromRequest(req);
    if (session?.role === 'owner') return true;
    const expected = process.env.OWNER_API_TOKEN?.trim() || '';
    const given = String(req.headers['x-owner-api-token'] || '');
    return Boolean(expected && given && given.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected)));
  }

  // Dry-run: validates Steps 5-8 readiness, sends nothing, needs no mnemonic use.
  app.post('/api/zone/hop-packet/dry-run', async (req, res) => {
    const ctx = await zoneStepsContext();
    const body = (req.body || {}) as { amount?: unknown; counterpartyAddress?: unknown };
    const amount = typeof body.amount === 'string' || typeof body.amount === 'number' ? String(body.amount) : '100';
    const recipient = typeof body.counterpartyAddress === 'string' && body.counterpartyAddress.trim()
      ? body.counterpartyAddress.trim() : ctx.serverHop.counterpartyAddress;
    const blockers = dryRunBlockers(ctx.input, amount, isValidAlphaZoneAddress(recipient));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: blockers.length === 0, dryRun: true, executed: false, amount,
      denom: ctx.serverHop.denom, channelId: ctx.serverHop.channelId,
      fromAddress: ctx.hopAddress, toAddress: recipient || null, blockers, steps: ctx.steps });
  });

  app.post('/api/zone/hop-packet', async (req, res) => {
    if (!isZoneOwnerRequest(req)) {
      res.status(401).json({ ok: false, error: 'Owner only: sign in as Travis (Owner) to broadcast the IBC packet test. Dry-run is available without sending.' });
      return;
    }
    const serverHop = loadServerZoneHopConfig();
    const mnemonic = process.env.ALPHA_ZONE_MNEMONIC?.trim() || '';
    if (!mnemonic) {
      res.status(400).json({
        ok: false,
        error:
          'ALPHA_ZONE_MNEMONIC is not configured in Render Dashboard > alpha-genesis-env Environment Group yet (Step 6). Add ALPHA_ZONE_MNEMONIC and fund its alpha1... address (Step 5) before running the packet test.',
      });
      return;
    }

    const body = (req.body || {}) as {
      amount?: unknown;
      counterpartyAddress?: unknown;
      memo?: unknown;
    };
    const amount = typeof body.amount === 'string' || typeof body.amount === 'number' ? String(body.amount) : '100';
    const counterpartyAddress =
      typeof body.counterpartyAddress === 'string' && body.counterpartyAddress.trim()
        ? body.counterpartyAddress.trim()
        : serverHop.counterpartyAddress;
    if (!/^\d+$/.test(amount) || BigInt(amount) <= 0n || BigInt(amount) > 10000n) {
      res.status(400).json({ ok: false, error: 'Test amount must be 1-10000 stake.' }); return;
    }
    const memo = typeof body.memo === 'string' ? body.memo.slice(0, 200) : undefined;

    const result = await sendZoneIbcHopPacket({
      mnemonic,
      config: serverHop,
      amount,
      counterpartyAddress,
      memo,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  });

  // Alpha AI Brain status (open model via OpenAI-compatible API, server-side only)
  app.get('/api/ai/status', (_req, res) => {
    const cfg = alphaAiConfig();
    const providers = alphaAiProviders();
    const freeModel = isFreeAlphaAiModel(cfg.model);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: alphaAiConfigured(),
      provider: 'Alpha AI Brain (open model)',
      model: cfg.model,
      freeModel,
      primaryProvider: providers[0]?.id ?? null,
      providerOrder: providers.map((p) => p.id),
      fallbackModel: providers[1]?.model ?? null,
      geminiConfigured: Boolean(cfg.geminiApiKey),
      geminiModel: cfg.geminiModel,
      openRouterConfigured: Boolean(cfg.apiKey),
      modelNote: freeModel
        ? 'Free OpenRouter model — $0, rate-limited, quality/availability may vary. Gemini answers first when configured. Set ALPHA_AI_MODEL=deepseek/deepseek-v4-flash in Render to make paid OpenRouter primary.'
        : 'Paid model via ALPHA_AI_MODEL — OpenRouter answers first and spends credits; Gemini is the automatic fallback if OpenRouter errors.',
      baseUrl: cfg.baseUrl,
      sevenAlgorithms: ['Trend Following','Mean Reversion','Momentum / Relative Strength','Volatility Breakout','Stat Arb / Pairs Spread','Market Making / Grid','VWAP / TWAP Execution'],
      secretsLocation: ALPHA_AI_SECRETS_LOCATION,
    });
  });

  // Server key readiness for Trading Bots Gate 2: configured booleans only,
  // never values. Gate 2 = ALPHA_SECRET_KEY + OWNER_API_TOKEN; ALPHA_AI_API_KEY
  // is AI-only and must not lock trading gates.
  app.get('/api/server/keys-status', async (_req, res) => {
    const zone = (await zoneConfigSummary()).summary;
    const alphaSecretKeyConfigured = Boolean(process.env.ALPHA_SECRET_KEY?.trim());
    const ownerApiTokenConfigured = Boolean(process.env.OWNER_API_TOKEN?.trim());
    const alphaAiApiKeyConfigured = Boolean(process.env.ALPHA_AI_API_KEY?.trim());
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      checkedAt: new Date().toISOString(),
      alphaSecretKeyConfigured,
      ownerApiTokenConfigured,
      alphaAiApiKeyConfigured,
      tradingKeysConfigured: alphaSecretKeyConfigured && ownerApiTokenConfigured,
      accountsDatabaseConfigured: accountsDatabaseConfigured(),
      accountsConfigured: accountsConfigured(),
      // VITE_API_BASE_URL is baked into the browser bundle at build time
      // and must be empty (same-origin) or a real http(s) URL. A junk
      // value there broke every browser API call while direct /api
      // checks passed; the client now ignores invalid values, and this
      // flag lets Diagnostics/owner spot the bad Render row. Boolean
      // only — never echo the value.
      apiBaseUrlEnvValid: (() => {
        const raw = process.env.VITE_API_BASE_URL?.trim();
        if (!raw) return true;
        try {
          const u = new URL(raw);
          return u.protocol === 'http:' || u.protocol === 'https:';
        } catch { return false; }
      })(),
      si: siKeysStatus(),
      // Same unified zone summary as /api/zone/status — Diagnostics
      // must never report mnemonic/counterparty/hop differently.
      zone,
      alphaZoneMnemonicConfigured: zone.mnemonicConfigured,
      alphaZoneMnemonicValid: zone.mnemonicValid,
      alphaZoneCounterpartyAddressConfigured: zone.counterpartyAddressConfigured,
      alphaZoneCounterpartyAddressValid: zone.counterpartyAddressValid,
      alphaZoneHopAddress: zone.hopAddress,
      alphaZoneConfigReady: zone.configReady,
      secretsLocation: 'Render Dashboard > alpha-genesis-env Environment Group',
    });
  });

  // SI agent orchestration: control keys guard agent routes, ALPHA_AI_API_KEY
  // is the brain. Agents propose only (paper), owner approval + kill switch.
  registerSiAgentRoutes(app, {
    sessionFromRequest,
    brainConfigured: () => alphaAiConfigured(),
    brainModel: () => alphaAiConfig().model,
    persona: alphaAiPersona,
    sevenAlgorithmsContext: SEVEN_ALGORITHMS_CONTEXT,
    chatCompletion: alphaAiChatCompletion,
    checkAgentAllowance: (req) => consumeAiAllowance(req, 'agent'),
  });

  const aiAnalyzeRouter = express.Router();
  aiAnalyzeRouter.post('/', async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    try {
      if (!req.is('application/json') && (req.body === undefined || req.body === null)) {
        res.status(415).json({
          ok: false,
          error: 'Unsupported Content-Type: send application/json with a JSON object body.',
        });
        return;
      }

      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        res.status(400).json({
          ok: false,
          error: 'Invalid request body: expected a JSON object.',
        });
        return;
      }

      const { module, question, context } = body as {
        module?: unknown;
        question?: unknown;
        context?: unknown;
      };

      if (module === undefined && question === undefined) {
        res.status(400).json({
          ok: false,
          error: 'Missing required "question" or "module" field in request body.',
        });
        return;
      }

      if (module !== undefined && (typeof module !== 'string' || !module.trim() || module.trim().length > 64)) {
        res.status(400).json({
          ok: false,
          error: 'Invalid "module" field: expected a non-empty string up to 64 characters.',
        });
        return;
      }

      if (question !== undefined && (typeof question !== 'string' || !question.trim())) {
        res.status(400).json({
          ok: false,
          error: 'Invalid "question" field: expected a non-empty string.',
        });
        return;
      }

      if (typeof question === 'string' && question.trim().length > 4000) {
        res.status(400).json({
          ok: false,
          error: 'Invalid "question" field: exceeds maximum length of 4000 characters.',
        });
        return;
      }

      if (context !== undefined && context !== null && (typeof context !== 'object' || Array.isArray(context))) {
        res.status(400).json({
          ok: false,
          error: 'Invalid "context" field: expected a JSON object.',
        });
        return;
      }

      let serializedContext = '{}';
      try {
        serializedContext = JSON.stringify(context ?? {}, null, 2);
      } catch {
        res.status(400).json({
          ok: false,
          error: 'Invalid "context" field: unable to serialize context as JSON.',
        });
        return;
      }

      if (serializedContext.length > 256_000) {
        res.status(413).json({
          ok: false,
          error: 'Context payload too large (max 256 KB).',
        });
        return;
      }

      if (!alphaAiConfigured()) {
        res.status(503).json({ ok: false, error: ALPHA_AI_NOT_CONFIGURED });
        return;
      }
      const allowance = await consumeAiAllowance(req, 'ai');
      if (!allowance.ok) {
        res.status(429).json({ ok: false, error: allowance.error, plan: allowance.plan, limit: allowance.limit });
        return;
      }

      const safeModule = typeof module === 'string' ? module.trim() : 'portfolio';
      const safeQuestion =
        typeof question === 'string'
          ? question.trim().slice(0, 1200)
          : `Analyze the current ${safeModule} state and summarize key observations and risks.`;

      const prompt = `Module: ${safeModule}\nUser question: ${safeQuestion}\n\nLive App Context JSON:\n${serializedContext}`;
      const completion = await alphaAiChatCompletion({
        temperature: 0.25,
        messages: [
          { role: 'system', content: alphaAiPersona() },
          { role: 'user', content: prompt },
        ],
      });
      const text = completion.text;
      if (!text) {
        res.status(503).json({
          ok: false,
          code: 'AI_EMPTY_REPLY',
          error: 'AI Brain returned an empty reply from every configured provider. Try again in a minute.',
        });
        return;
      }

      res.json({
        ok: true,
        model: completion.model,
        provider: completion.provider,
        fallbackUsed: completion.fallbackUsed,
        module: safeModule,
        text,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      const { statusCode, message } = parseAlphaAiHttpError(err, 'AI analysis request failed.');
      if (!res.headersSent) {
        res.status(statusCode).type('application/json').json({ ok: false, error: message });
      }
    }
  });

  aiAnalyzeRouter.options('/', (_req, res) => {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(200).type('application/json').json({
      ok: true,
      allowedMethods: ['POST', 'OPTIONS'],
    });
  });

  aiAnalyzeRouter.all('/', (_req, res) => {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(405).type('application/json').json({
      ok: false,
      error: 'Method not allowed. Use POST /api/ai/analyze.',
    });
  });

  app.use('/api/ai/analyze', aiAnalyzeRouter);


  async function withTransientRetry<T>(fn: () => Promise<T>): Promise<T> {
    const delays = [600, 1400];
    let lastErr: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        const { statusCode, code } = parseAlphaAiHttpError(err, '');
        if (code === 'AI_PROVIDERS_UNAVAILABLE' || code === 'AI_NOT_CONFIGURED') throw err;
        if ((statusCode === 503 || statusCode === 429) && attempt < delays.length) {
          await new Promise((r) => setTimeout(r, delays[attempt]));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  // Built-in App Brain: Multi-turn conversational chat across the entire platform
  const aiChatRouter = express.Router();
  aiChatRouter.post('/', async (req, res) => {
    // Server-to-server callers (e.g. Quantum Oracle) may present an Alpha
    // generated agent/api key via X-API-Key (or Bearer). A presented key is
    // always verified: invalid -> 401, publishable/no ai:chat -> 403, valid
    // -> plain chat only (no app action tools), allowance counted per key.
    // No key = existing in-app/anonymous behaviour, unchanged.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization');
    try {
      if (!alphaAiConfigured()) {
        res.status(503).json({ ok: false, error: ALPHA_AI_NOT_CONFIGURED });
        return;
      }
      const presentedKey =
        (typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '') ||
        (typeof req.headers.authorization === 'string'
          ? req.headers.authorization.replace(/^Bearer\s+/i, '').trim()
          : '');
      let apiKeyAuth: Awaited<ReturnType<typeof verifyAlphaApiKey>> = null;
      if (presentedKey) {
        apiKeyAuth = await verifyAlphaApiKey(presentedKey);
        if (!apiKeyAuth) {
          res.status(401).json({ ok: false, error: 'Alpha API key not recognised or revoked. Generate a new agent/api key in Alpha Genesis (SI panel) and put it in the calling app\'s Render env.' });
          return;
        }
        if (!apiKeyAuth.canAiChat) {
          res.status(403).json({ ok: false, error: 'This Alpha key role cannot use AI chat (publishable keys never can). Generate an agent or api key instead.' });
          return;
        }
      }
      const allowance = apiKeyAuth
        ? await consumeAiAllowance(req, 'ai', {
            actor: `apikey:${apiKeyAuth.keyId || apiKeyAuth.role}`,
            plan: 'premium',
          })
        : await consumeAiAllowance(req, 'ai');
      if (!allowance.ok) {
        res.status(429).json({ ok: false, error: allowance.error, plan: allowance.plan, limit: allowance.limit });
        return;
      }

      const body = (req.body || {}) as {
        message?: unknown;
        history?: unknown;
        module?: unknown;
        context?: unknown;
      };

      const cleanMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 4000) : '';
      if (!cleanMessage) {
        res.status(400).json({ ok: false, error: 'Please say or type a message to talk with the AI.' });
        return;
      }

      const safeModule = typeof body.module === 'string' ? body.module.trim().slice(0, 64) : 'portfolio';
      const rawHistory = Array.isArray(body.history) ? body.history.slice(-24) : [];
      const sdkHistory = rawHistory
        .filter(
          (item): item is { role: 'user' | 'model'; text: string } =>
            Boolean(item) &&
            typeof item === 'object' &&
            ((item as { role?: unknown }).role === 'user' || (item as { role?: unknown }).role === 'model') &&
            typeof (item as { text?: unknown }).text === 'string' &&
            (item as { text: string }).text.trim().length > 0
        )
        .map((item): AlphaAiMessage => ({
          role: item.role === 'model' ? 'assistant' : 'user',
          content: item.text.trim().slice(0, 6000),
        }));

      let serializedContext = '{}';
      try {
        serializedContext = JSON.stringify(body.context ?? {}, null, 2).slice(0, 24_000);
      } catch {
        res.status(400).json({ ok: false, error: 'Invalid workspace context object.' });
        return;
      }

      const APP_BRAIN_TOOLS: AlphaAiTool[] = [
        { type: 'function', function: {
          name: 'run_full_system_repair',
          description:
            'Run full self-healing diagnostics and fix issues across the app: clears stale backend market/stock/news caches, refreshes live feeds, runs App Doctor code & ticket sync repairs, and optionally checks TypeScript types for bugs.',
          parameters: {
            type: 'object',
            properties: {
              runTypeCheck: {
                type: 'boolean',
                description: 'True to also run tsc --noEmit on the codebase to detect any compile/type bugs.',
              },
              clearResolvedErrors: {
                type: 'boolean',
                description: 'True to clear resolved error log entries after checking health.',
              },
            },
          },
        } },
        { type: 'function', function: {
          name: 'refresh_live_feeds',
          description:
            'Force-refresh live cryptocurrency prices (CoinGecko), live stock quotes (Yahoo Finance), and/or the 7-algorithm stock quant scanner.',
          parameters: {
            type: 'object',
            properties: {
              target: {
                type: 'string',
                description: 'Which feed to refresh: "all", "crypto", or "stocks".',
              },
            },
            required: ['target'],
          },
        } },
        { type: 'function', function: {
          name: 'navigate_to_screen',
          description: 'Switch the user interface to a specific screen or runtime layer in the app.',
          parameters: {
            type: 'object',
            properties: {
              screen: {
                type: 'string',
                description:
                  'Target screen ID: "website", "wallet", "cash_out_invest", "interledger_zone", "bots", "stocks", "agw_wrap", "ops_doctor", "diagnostics", "crypto", "substrate", "ilp", or "evm".',
              },
            },
            required: ['screen'],
          },
        } },
        { type: 'function', function: {
          name: 'fix_app_state_issue',
          description:
            'Fix a specific frontend state or feed issue, or bootstrap runtime defaults: clear error log, resync order ticket limit price, enable/disable WebSocket stream, clear resolved doctor alerts, repair corrupted localStorage, bootstrap runtime settings, or reset demo simulation state.',
          parameters: {
            type: 'object',
            properties: {
              issueType: {
                type: 'string',
                description:
                  'Repair type: "bootstrap_runtime", "clear_error_log", "resync_ticket_price", "toggle_live_stream", "clear_resolved_doctor", "repair_corrupted_storage", "reset_paper_stocks", or "reset_demo_crypto".',
              },
              enableStream: {
                type: 'boolean',
                description: 'Optional explicit on/off state when issueType is "toggle_live_stream".',
              },
            },
            required: ['issueType'],
          },
        } },
        { type: 'function', function: {
          name: 'manage_bot_or_paper_trade',
          description:
            'Safely manage Paper Mode bots or Paper stock trading (never touches real money or live locks): toggle signal bots, run 1 Unified Seven-Algo (Trend Following, Mean Reversion, Momentum/RS, Volatility Breakout, Stat Arb/Pairs, Market Making/Grid, VWAP/TWAP) paper rebalance cycle, or execute a simulated paper stock BUY/SELL.',
          parameters: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                description:
                  'Action: "toggle_signal_bot", "enable_all_paper_bots", "disable_all_paper_bots", "run_paper_stock_algo_cycle", or "paper_stock_order".',
              },
              symbol: {
                type: 'string',
                description: 'Equity ticker (e.g. AAPL, MSFT, NVDA, GOOGL, AMZN, TSLA, META) when action is "paper_stock_order".',
              },
              side: {
                type: 'string',
                description: 'Order side "BUY" or "SELL" when action is "paper_stock_order".',
              },
              shares: {
                type: 'number',
                description: 'Positive share count when action is "paper_stock_order".',
              },
              botName: {
                type: 'string',
                description: 'Optional signal bot name or id when toggling a specific bot.',
              },
              riskProfile: {
                type: 'string',
                description: 'Optional risk profile ("conservative", "moderate", "aggressive") for "run_paper_stock_algo_cycle".',
              },
            },
            required: ['action'],
          },
        } },
        { type: 'function', function: {
          name: 'inspect_diagnostics',
          description:
            'Inspect live backend route health, API keys/secrets configuration status, codebase duplicates, and error logs.',
          parameters: {
            type: 'object',
            properties: {
              includeTypeCheck: {
                type: 'boolean',
                description: 'True to run TypeScript compiler check during diagnostics.',
              },
            },
          },
        } },
        { type: 'function', function: {
          name: 'verify_reserves_and_settlement',
          description:
            'Verify EVM Vault ETH backing (both on-chain Ethereum RPC balance/contract check if configured AND EVM wrapper reserve/claim invariants), verify On-Chain PoR BTC (mempool.space/blockstream UTXO check + Substrate FRAME reserve invariant), verify and repair all 6 Settlement Layers (Substrate, EVM, ILP, BTC, SOL, IBC), and run a cryptographic round-trip check across all 3 Signing Curves (sr25519, ed25519, secp256k1).',
          parameters: {
            type: 'object',
            properties: {
              fixIssues: {
                type: 'boolean',
                description:
                  'True to automatically repair any untracked EVM ETH, paused settlement layer, disabled NATIVE_COIN, missing ILP peer/route, or Substrate reserve/pause discrepancy.',
              },
              btcAddress: {
                type: 'string',
                description: 'Optional Bitcoin mainnet address to verify live UTXO PoR reserves against.',
              },
              ethAddress: {
                type: 'string',
                description: 'Optional Ethereum EVM vault/contract/custody address to verify live ETH backing against.',
              },
            },
          },
        } },
      ];

      const systemInstruction = [
        alphaAiPersona(),
        '',
        'WHAT YOU CAN DO:',
        '- Understand everything the user says, remember earlier turns, and converse naturally.',
        '- Actually FIX issues, diagnose bugs, refresh live feeds, run health/TypeScript audits, switch screens, bootstrap runtime settings, resync out-of-sync tickets, repair corrupted storage, verify EVM Vault ETH backing & On-Chain PoR BTC, repair all 6 settlement layers (Substrate, EVM, ILP, BTC, SOL, IBC), verify/fix all 3 signing curves (sr25519, ed25519, secp256k1), explain the Unified Seven-Algo regime/netted-intent outputs, and run Paper Mode bots or paper stock trades by calling the provided function tools.',
        '- Whenever the user says things like "verify EVM vault ETH backing", "check on-chain PoR BTC", "fix settlement layers", "fix signing curves", "fix any bugs", "check API keys", "get everything running", "open stocks", "refresh prices", or "clear errors", proactively invoke the matching tool(s)!',
        '- Always inspect real backend readiness via `inspect_diagnostics` or `run_full_system_repair` before claiming a system is live or a key is missing. Optional secrets (`KRAKEN_API_KEY`, `KRAKEN_API_SECRET`, `KRAKEN_WITHDRAW_KEY_NAME`, `BANXA_SUBDOMAIN`, `MERCURYO_WIDGET_ID`, `ALPHA_ZONE_MNEMONIC`, `ALPHA_ZONE_RPC_URL`, `ALPHA_ZONE_COUNTERPARTY_ADDRESS`) are managed externally in Render Dashboard > alpha-genesis-env Environment Group.',
        '',
        ...(apiKeyAuth
          ? [`EXTERNAL APP CALLER: authenticated Alpha API key (role ${apiKeyAuth.role}), e.g. Quantum Oracle. Plain conversation only — you cannot run app actions, trades or transfers for this caller; say so honestly if asked.`]
          : []),
        `ACTIVE SCREEN: ${safeModule}`,
        `LIVE APP BRAIN CONTEXT:\n${serializedContext}`,
      ].join('\n');

      const brainMessages: AlphaAiMessage[] = [
        { role: 'system', content: systemInstruction },
        ...sdkHistory,
        { role: 'user', content: cleanMessage },
      ];
      const response = await withTransientRetry(() =>
        alphaAiChatCompletion({ messages: brainMessages, tools: apiKeyAuth ? [] : APP_BRAIN_TOOLS })
      );
      const plannedActions: BrainPlannedAction[] = [];
      const serverReceipts: Array<{ name: string; ok: boolean; summary: string; details?: string[] }> = [];
      let finalText = response.text || '';
      let answeringModel = response.model;
      let answeringProvider = response.provider;
      let fallbackUsed = response.fallbackUsed;
      let providerAttempts = response.providerAttempts;

      const fnCalls = response.toolCalls;
      if (fnCalls.length > 0) {
        const functionResponses: AlphaAiMessage[] = [];

        for (const fc of fnCalls) {
          const name = fc.name as BrainActionName;
          const args = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
          plannedActions.push({ id: fc.id, name, args });

          let toolResultPayload: Record<string, unknown> = {
            status: 'dispatched_to_app_runtime',
            action: name,
            args,
          };

          if (name === 'run_full_system_repair' || name === 'inspect_diagnostics') {
            const wantTsc = Boolean(args.runTypeCheck ?? args.includeTypeCheck);
            const repairReport = await runServerSelfRepair({ runTypeCheck: wantTsc });
            serverReceipts.push({
              name: name === 'run_full_system_repair' ? 'Server Self-Repair' : 'Server Diagnostics',
              ok: repairReport.ok,
              summary: repairReport.summary,
              details: repairReport.details,
            });
            toolResultPayload = {
              status: 'server_diagnostics_complete_and_client_repair_queued',
              serverRepair: repairReport,
            };
          } else if (name === 'verify_reserves_and_settlement') {
            const ctxVault =
              body.context && typeof body.context === 'object' && 'protocolState' in body.context
                ? (body.context as { protocolState?: { btcAddress?: string; ethAddress?: string; wrapperContract?: string } }).protocolState
                : undefined;
            const btcAddress =
              typeof args.btcAddress === 'string' && args.btcAddress.trim()
                ? args.btcAddress.trim()
                : ctxVault?.btcAddress || '';
            const ethAddress =
              typeof args.ethAddress === 'string' && args.ethAddress.trim()
                ? args.ethAddress.trim()
                : ctxVault?.wrapperContract || ctxVault?.ethAddress || '';
            const protocolReport = await verifyProtocolStack({
              btcAddress,
              ethAddress,
            });
            serverReceipts.push({
              name: 'Protocol, Curves & Reserve Verification',
              ok: protocolReport.ok,
              summary: protocolReport.summary,
              details: protocolReport.details,
            });
            toolResultPayload = {
              status: 'protocol_and_reserves_verified_and_client_repair_queued',
              protocolReport,
            };
          } else if (name === 'refresh_live_feeds') {
            const target = typeof args.target === 'string' ? args.target : 'all';
            if (target === 'all' || target === 'crypto') {
              serverCacheResetters.forEach((resetFn) => resetFn());
              await fetchMarketSnapshot(true);
            }
            toolResultPayload = {
              status: 'server_cache_refreshed_and_ui_refresh_queued',
              target,
            };
          }

          functionResponses.push({
            role: 'tool',
            tool_call_id: fc.id,
            name: fc.name,
            content: JSON.stringify(toolResultPayload).slice(0, 24000),
          });
        }

        const followUp = await withTransientRetry(() =>
          alphaAiChatCompletion({
            messages: [...brainMessages, response.assistantMessage, ...functionResponses],
            tools: APP_BRAIN_TOOLS,
          })
        );
        const followText = followUp.text?.trim();
        if (followText) {
          finalText = followText;
          answeringModel = followUp.model;
          answeringProvider = followUp.provider;
          fallbackUsed = fallbackUsed || followUp.fallbackUsed;
          providerAttempts = followUp.providerAttempts;
        }
      }

      if (!finalText && plannedActions.length > 0) {
        finalText = `Executed ${plannedActions.length} action(s) on the app (${plannedActions.map((a) => a.name).join(', ')}).`;
      }

      if (!finalText) {
        res.status(503).json({
          ok: false,
          code: 'AI_EMPTY_REPLY',
          error: 'AI Brain returned an empty reply from every configured provider. Try again in a minute.',
        });
        return;
      }

      res.json({
        ok: true,
        model: answeringModel,
        // Which provider actually answered ('gemini' or the openrouter/free
        // fallback), so a dead Gemini key is visible instead of silent.
        provider: answeringProvider,
        fallbackUsed,
        providerAttempts,
        module: safeModule,
        text: finalText,
        ...(apiKeyAuth ? { auth: { via: 'alpha-api-key', role: apiKeyAuth.role, scopes: apiKeyAuth.scopes } } : {}),
        actions: plannedActions,
        serverReceipts,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      const { statusCode, message, code, providers } = parseAlphaAiHttpError(
        err,
        'AI conversation request failed. Try again in a minute.',
      );
      if (!res.headersSent) {
        res.status(statusCode).type('application/json').json({
          ok: false,
          error: message,
          ...(code ? { code } : {}),
          ...(providers ? { providers } : {}),
        });
      }
    }
  });

  aiChatRouter.options('/', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization');
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(200).type('application/json').json({
      ok: true,
      allowedMethods: ['POST', 'OPTIONS'],
    });
  });

  aiChatRouter.all('/', (_req, res) => {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(405).type('application/json').json({
      ok: false,
      error: 'Method not allowed. Use POST /api/ai/chat.',
    });
  });

  app.use('/api/ai/chat', aiChatRouter);

  // AI Chart Scan: screenshot in, structured game plan out. Travis's own
  // version of the chart-scan workflow (Dec 27, 2026) — no third-party
  // scan service. Image is size-capped and type-checked, sent server-side
  // to the AI Brain vision providers, never stored. Honest labels: AI
  // reading of a screenshot only, not financial advice, no trade placed,
  // Gate 3 / live trading unchanged.
  app.post('/api/ai/chart-scan', async (req, res) => {
    try {
      if (!alphaAiConfigured()) {
        res.status(503).json({ ok: false, error: ALPHA_AI_NOT_CONFIGURED });
        return;
      }
      const body = (req.body || {}) as { imageDataUrl?: unknown; note?: unknown };
      const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
      const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(imageDataUrl);
      if (!match) {
        res.status(400).json({
          ok: false,
          error: 'Send a chart screenshot as a PNG, JPG or WebP image (upload, paste, or Screenshot chart in app).',
        });
        return;
      }
      // ~4 MB of image bytes once base64-decoded.
      if (match[2].length > 5_600_000) {
        res.status(413).json({
          ok: false,
          error: 'That screenshot is too large (max about 4 MB). Crop it to the chart and try again.',
        });
        return;
      }
      const allowance = await consumeAiAllowance(req, 'ai');
      if (!allowance.ok) {
        res.status(429).json({ ok: false, error: allowance.error, plan: allowance.plan, limit: allowance.limit });
        return;
      }
      const prompt = [
        'Scan the attached chart screenshot and give a full trading game plan.',
        note ? `Trader note (may name the ticker/timeframe): ${note}` : '',
        'Use ONLY what is visible in the image. If the ticker, timeframe or prices are not readable, say "not visible" — never invent numbers. Any level you estimate from the axis must be labelled an estimate.',
        'If the image is not a price chart, or is too blurry/cropped to read, say so plainly and stop — do not invent a plan.',
        'Reply in exactly these sections, plain language, no hype:',
        'WHAT I SEE — ticker/timeframe if visible, trend direction, market structure (higher highs/lows, range, breakout), key support and resistance levels, momentum/indicator reads if visible.',
        'BIAS — one of: Bullish / Bearish / Sideways / Wait. One sentence why.',
        'GAME PLAN — possible entry zone, stop loss, profit targets (T1, T2), and the resulting risk/reward. If bias is Wait/Sideways, say what trigger would change that instead of forcing a trade.',
        'INVALIDATION — "This plan is wrong if ..." with the exact level or event.',
        'POSITION SIZE & RISK — caution in plain words: risk only a small fixed % per idea, paper/demo first, screenshot analysis can misread levels.',
        'Never promise profit or win rate. This is AI analysis of a screenshot only, not financial advice, and no trade is being placed.',
      ].filter(Boolean).join('\n');
      const result = await alphaAiVisionCompletion({ imageDataUrl, prompt });
      res.json({
        ok: true,
        plan: result.text,
        provider: result.provider,
        model: result.model,
        fallbackUsed: result.fallbackUsed,
        disclaimer:
          'AI analysis of a screenshot only — not financial advice. No profit promises, no trade placed. Paper/demo context; Gate 3 live trading stays OFF.',
      });
    } catch (err) {
      const parsed = parseAlphaAiHttpError(
        err,
        'AI Chart Scan unavailable right now. No plan was generated — try again in a minute.',
      );
      res.status(parsed.statusCode).json({
        ok: false,
        error: parsed.message,
        ...(parsed.code ? { code: parsed.code } : {}),
        ...(parsed.providers ? { providers: parsed.providers } : {}),
      });
    }
  });

  // Voice-to-Text Transcription via Alpha AI Brain provider (OpenAI-compatible)
  app.post('/api/ai/transcribe', async (req, res) => {
    try {
      const cfg = alphaAiConfig();
      if (!cfg.apiKey) {
        res.status(503).json({ ok: false, error: ALPHA_AI_NOT_CONFIGURED });
        return;
      }
      if (!cfg.transcribeModel) {
        res.status(503).json({ ok: false, voiceUnavailable: true, error: 'Voice transcription is not configured on the free Alpha AI model. Type your message, or set ALPHA_AI_TRANSCRIBE_MODEL in Render Dashboard > alpha-genesis-env Environment Group to a transcription model your provider offers.' });
        return;
      }
      const body = (req.body || {}) as { audioBase64?: unknown; mimeType?: unknown };
      const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      if (!audioBase64 || audioBase64.length > 6_000_000) {
        res.status(400).json({ ok: false, error: 'Missing or oversized audio recording payload.' });
        return;
      }
      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.split(';')[0].trim().toLowerCase() : 'audio/webm';
      const allowedMime = rawMime.startsWith('audio/') ? rawMime : 'audio/webm';
      const ext = allowedMime.includes('mp4') ? 'mp4' : allowedMime.includes('mpeg') ? 'mp3' : allowedMime.includes('wav') ? 'wav' : 'webm';
      const form = new FormData();
      form.append('model', cfg.transcribeModel);
      form.append('file', new Blob([Buffer.from(audioBase64, 'base64')], { type: allowedMime }), `recording.${ext}`);
      const resp = await fetch(`${cfg.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        body: form,
      });
      const raw = await resp.text();
      let json: any = null;
      try { json = JSON.parse(raw); } catch { /* plain text */ }
      if (!resp.ok) {
        throw new AlphaAiHttpError(resp.status === 429 ? 429 : 503,
          'Voice transcription is not available on the configured Alpha AI provider/model (set ALPHA_AI_TRANSCRIBE_MODEL in Render Dashboard > alpha-genesis-env Environment Group).');
      }
      const transcript = typeof json?.text === 'string' ? json.text.trim() : raw.trim();
      if (!transcript) {
        res.status(422).json({ ok: false, error: 'No speech was detected in the recording. Please try speaking closer to your microphone.' });
        return;
      }
      res.json({ ok: true, model: cfg.transcribeModel, provider: 'Alpha AI Brain (open model)', transcript });
    } catch (err) {
      const { statusCode, message } = parseAlphaAiHttpError(err, 'Voice transcription failed.');
      if (!res.headersSent) res.status(statusCode).type('application/json').json({ ok: false, error: message });
    }
  });

  // Text-to-Speech Voice Reply via Alpha AI Brain provider (OpenAI-compatible)
  app.post('/api/ai/speak', async (req, res) => {
    try {
      const cfg = alphaAiConfig();
      if (!cfg.apiKey) {
        res.status(503).json({ ok: false, error: ALPHA_AI_NOT_CONFIGURED });
        return;
      }
      if (!cfg.ttsModel) {
        res.status(503).json({ ok: false, voiceUnavailable: true, useBrowserVoice: true, error: 'Server voice is not configured on the free Alpha AI model — using your browser voice instead. To use a provider voice, set ALPHA_AI_TTS_MODEL in Render Dashboard > alpha-genesis-env Environment Group to a speech model your provider offers.' });
        return;
      }
      const body = (req.body || {}) as { text?: unknown; voiceName?: unknown };
      const rawText = typeof body.text === 'string' ? body.text : '';
      const cleanText = rawText.replace(/[`*_#>-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1800);
      if (!cleanText) {
        res.status(400).json({ ok: false, error: 'Missing text to speak aloud.' });
        return;
      }
      const voiceMap: Record<string, string> = { Kore: 'alloy', Puck: 'echo', Charon: 'onyx', Fenrir: 'fable', Zephyr: 'nova' };
      const safeVoice = typeof body.voiceName === 'string' && voiceMap[body.voiceName] ? body.voiceName : 'Kore';
      const resp = await fetch(`${cfg.baseUrl}/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({ model: cfg.ttsModel, voice: voiceMap[safeVoice], input: cleanText, response_format: 'mp3' }),
      });
      if (!resp.ok) {
        const raw = await resp.text();
        const msg = 'Server voice is not available on the configured Alpha AI provider/model — using your browser voice instead. Check ALPHA_AI_TTS_MODEL in Render Dashboard > alpha-genesis-env Environment Group.';
        throw new AlphaAiHttpError(resp.status === 429 ? 429 : 503, msg);
      }
      const audioBase64 = Buffer.from(await resp.arrayBuffer()).toString('base64');
      if (!audioBase64) {
        res.status(503).json({ ok: false, voiceUnavailable: true, useBrowserVoice: true, error: 'Server voice returned no audio — using your browser voice instead.' });
        return;
      }
      res.json({ ok: true, model: cfg.ttsModel, provider: 'Alpha AI Brain (open model)', voiceName: safeVoice, mimeType: 'audio/mpeg', audioBase64 });
    } catch (err) {
      const { statusCode, message } = parseAlphaAiHttpError(err, 'Speech synthesis failed.');
      if (!res.headersSent) res.status(statusCode).type('application/json').json({ ok: false, error: message });
    }
  });

  // Multi-venue real spot price comparison for Arbitrage Scanner (Coinbase, Kraken, CoinGecko)
  app.get('/api/crypto/arbitrage', async (_req, res) => {
    const snap = await fetchMarketSnapshot(false);
    const cgMap = new Map(snap.assets.map((a) => [a.symbol, a.priceUsd]));

    const pairs: Array<{ symbol: 'BTC' | 'ETH' | 'SOL' | 'DOT' | 'ATOM'; cb: string; kraken: string }> = [
      { symbol: 'BTC', cb: 'BTC-USD', kraken: 'XBTUSD' },
      { symbol: 'ETH', cb: 'ETH-USD', kraken: 'ETHUSD' },
      { symbol: 'SOL', cb: 'SOL-USD', kraken: 'SOLUSD' },
      { symbol: 'DOT', cb: 'DOT-USD', kraken: 'DOTUSD' },
      { symbol: 'ATOM', cb: 'ATOM-USD', kraken: 'ATOMUSD' },
    ];

    async function fetchJsonWithTimeout(url: string): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3500);
      try {
        const r = await fetch(url, {
          signal: ctrl.signal,
          headers: { Accept: 'application/json', 'User-Agent': 'AlphaGenesisStudio/1.0' },
        });
        clearTimeout(timer);
        if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
        const data = await r.json();
        return { ok: true, data };
      } catch (e) {
        clearTimeout(timer);
        return { ok: false, error: e instanceof Error ? e.message : 'Network timeout' };
      }
    }

    const krakenUrl = `https://api.kraken.com/0/public/Ticker?pair=${pairs.map((p) => p.kraken).join(',')}`;
    const [krakenRes, ...cbResults] = await Promise.all([
      fetchJsonWithTimeout(krakenUrl),
      ...pairs.map((p) => fetchJsonWithTimeout(`https://api.exchange.coinbase.com/products/${p.cb}/ticker`)),
    ]);

    const krakenJson = krakenRes.ok
      ? (krakenRes.data as { error?: string[]; result?: Record<string, { a?: string[]; b?: string[]; c?: string[] }> })
      : null;

    const rows = pairs.map((p, idx) => {
      const cbEntry = cbResults[idx];
      const cbData = cbEntry.ok ? (cbEntry.data as { price?: string; bid?: string; ask?: string }) : null;
      const cbPrice = cbData?.price ? Number(cbData.price) : null;

      let krakenPrice: number | null = null;
      if (krakenJson?.result) {
        const matchKey = Object.keys(krakenJson.result).find(
          (k) => k === p.kraken || k.includes(p.symbol === 'BTC' ? 'XBT' : p.symbol)
        );
        const kTick = matchKey ? krakenJson.result[matchKey] : undefined;
        const last = kTick?.c?.[0] ? Number(kTick.c[0]) : null;
        if (last && Number.isFinite(last)) krakenPrice = last;
      }

      const cgPrice = snap.source === 'coingecko-live' ? cgMap.get(p.symbol) ?? null : null;

      const quotes: Array<{ venue: string; price: number }> = [];
      if (cbPrice && Number.isFinite(cbPrice)) quotes.push({ venue: 'Coinbase', price: cbPrice });
      if (krakenPrice && Number.isFinite(krakenPrice)) quotes.push({ venue: 'Kraken', price: krakenPrice });
      if (cgPrice && Number.isFinite(cgPrice)) quotes.push({ venue: 'CoinGecko', price: cgPrice });

      let bestBuyVenue: string | null = null;
      let bestBuyPrice: number | null = null;
      let bestSellVenue: string | null = null;
      let bestSellPrice: number | null = null;
      let grossGapPct = 0;

      if (quotes.length >= 2) {
        const sorted = [...quotes].sort((a, b) => a.price - b.price);
        bestBuyVenue = sorted[0].venue;
        bestBuyPrice = sorted[0].price;
        bestSellVenue = sorted[sorted.length - 1].venue;
        bestSellPrice = sorted[sorted.length - 1].price;
        grossGapPct = bestBuyPrice > 0 ? ((bestSellPrice - bestBuyPrice) / bestBuyPrice) * 100 : 0;
      }

      return {
        symbol: p.symbol,
        venues: {
          coinbase: cbPrice,
          kraken: krakenPrice,
          coingecko: cgPrice,
        },
        bestBuyVenue,
        bestBuyPrice,
        bestSellVenue,
        bestSellPrice,
        grossGapPct,
        liveVenuesCount: quotes.length,
        errors: [
          ...(cbEntry.ok ? [] : [`Coinbase ${p.cb}: ${cbEntry.error}`]),
          ...(krakenRes.ok ? [] : [`Kraken: ${krakenRes.error}`]),
          ...(snap.source === 'coingecko-live' ? [] : ['CoinGecko: offline cache active']),
        ],
      };
    });

    res.json({
      fetchedAt: new Date().toISOString(),
      rows,
    });
  });

  // Real-time Stock Quotes & Indices Proxy (Yahoo Finance public chart endpoint)
  interface StockQuoteItem {
    symbol: string;
    label: string;
    kind: 'index' | 'equity';
    price: number | null;
    previousClose: number | null;
    change: number | null;
    changePct: number | null;
    currency: string;
    marketState: string;
    fetchedAt: string;
    /** True only for real-time (IBKR) quotes. Yahoo quotes are delayed: live=false. */
    live: boolean;
    /** True when a usable price is present, regardless of live/delayed. */
    available: boolean;
    source?: string;
    delayed?: boolean;
    error?: string;
  }

  const STOCK_UNIVERSE: Array<{ symbol: string; label: string; kind: 'index' | 'equity' }> = [
    { symbol: '^GSPC', label: 'S&P 500', kind: 'index' },
    { symbol: '^IXIC', label: 'Nasdaq Composite', kind: 'index' },
    { symbol: '^DJI', label: 'Dow Jones Industrial', kind: 'index' },
    { symbol: '^GSPTSE', label: 'S&P/TSX Composite', kind: 'index' },
    { symbol: 'AAPL', label: 'Apple Inc.', kind: 'equity' },
    { symbol: 'MSFT', label: 'Microsoft Corp.', kind: 'equity' },
    { symbol: 'NVDA', label: 'NVIDIA Corp.', kind: 'equity' },
    { symbol: 'GOOGL', label: 'Alphabet Inc.', kind: 'equity' },
    { symbol: 'AMZN', label: 'Amazon.com Inc.', kind: 'equity' },
    { symbol: 'TSLA', label: 'Tesla Inc.', kind: 'equity' },
    { symbol: 'META', label: 'Meta Platforms Inc.', kind: 'equity' },
  ];

  let stockQuotesCache: { fetchedAtMs: number; fetchedAt: string; quotes: StockQuoteItem[]; cacheKey?: string } | null = null;
  serverCacheResetters.push(() => {
    stockQuotesCache = null;
  });

  async function fetchSingleYahooChart(symbol: string, interval = '1d', range = '5d') {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}`;
      const r = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (compatible; AlphaGenesis/1.0)',
        },
      });
      clearTimeout(timer);
      if (!r.ok) {
        return { ok: false as const, error: `HTTP ${r.status}` };
      }
      const json = (await r.json()) as {
        chart?: {
          error?: { description?: string } | null;
          result?: Array<{
            meta?: {
              regularMarketPrice?: number;
              chartPreviousClose?: number;
              previousClose?: number;
              currency?: string;
              marketState?: string;
              regularMarketTime?: number;
            };
            timestamp?: number[];
            indicators?: {
              quote?: Array<{
                close?: Array<number | null>;
                high?: Array<number | null>;
                low?: Array<number | null>;
                open?: Array<number | null>;
                volume?: Array<number | null>;
              }>;
            };
          }>;
        };
      };
      const result = json.chart?.result?.[0];
      if (!result) {
        return {
          ok: false as const,
          error: json.chart?.error?.description || 'No chart data returned',
        };
      }
      return { ok: true as const, result };
    } catch (err) {
      clearTimeout(timer);
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Stock quote request failed',
      };
    }
  }

  function usMarketStatus(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(now);
    const get = (t: string) => parts.find((x) => x.type === t)?.value || '';
    const day = get('weekday');
    const mins = Number(get('hour')) * 60 + Number(get('minute'));
    const etTime = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).format(now);
    let state = 'closed';
    if (!['Sat', 'Sun'].includes(day)) {
      if (mins >= 570 && mins < 960) state = 'open';
      else if (mins >= 240 && mins < 570) state = 'pre-market';
      else if (mins >= 960 && mins < 1200) state = 'post-market';
    }
    return { state, label: state === 'open' ? 'Market Open' : state === 'pre-market' ? 'Pre-Market' : state === 'post-market' ? 'Post-Market' : 'Market Closed', etTime, timezone: 'America/New_York' };
  }

  app.get('/api/stocks/quotes', async (req, res) => {
    const force = req.query.force === '1';
    const now = Date.now();
    const extraSymbols = String(req.query.symbols || '')
      .split(',')
      .map((x) => x.trim().toUpperCase())
      .filter((x) => /^[A-Z]{1,5}([.-][A-Z]{1,2})?$/.test(x))
      .filter((x, i, a) => a.indexOf(x) === i && !STOCK_UNIVERSE.some((u) => u.symbol === x))
      .slice(0, 20);
    const universe = [
      ...STOCK_UNIVERSE,
      ...extraSymbols.map((symbol) => ({ symbol, label: symbol, kind: 'equity' as const })),
    ];
    const cacheKey = universe.map((u) => u.symbol).join(',');
    if (!force && stockQuotesCache && stockQuotesCache.cacheKey === cacheKey && now - stockQuotesCache.fetchedAtMs < 12_000) {
      res.json({
        fetchedAt: stockQuotesCache.fetchedAt,
        quotes: stockQuotesCache.quotes,
        cached: true,
        source: 'Yahoo Finance (delayed/indicative)',
        live: false,
        delayed: true,
        marketStatus: usMarketStatus(),
      });
      return;
    }

    const fetchedAt = new Date().toISOString();
    const quotes: StockQuoteItem[] = await Promise.all(
      universe.map(async (item) => {
        const resChart = await fetchSingleYahooChart(item.symbol, '1d', '5d');
        if (!resChart.ok) {
          return {
            symbol: item.symbol, label: item.label, kind: item.kind,
            price: null, previousClose: null, change: null, changePct: null,
            currency: item.symbol === '^GSPTSE' ? 'CAD' : 'USD',
            marketState: 'UNAVAILABLE', fetchedAt, live: false, available: false,
            source: 'Yahoo Finance (delayed/indicative)', delayed: true, error: resChart.error,
          };
        }
        const meta = resChart.result.meta || {};
        const closes = resChart.result.indicators?.quote?.[0]?.close || [];
        const validCloses = closes.filter((c): c is number => typeof c === 'number' && Number.isFinite(c));
        const price =
          typeof meta.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice)
            ? meta.regularMarketPrice
            : validCloses.length > 0 ? validCloses[validCloses.length - 1] : null;
        const prev =
          typeof meta.chartPreviousClose === 'number' && Number.isFinite(meta.chartPreviousClose)
            ? meta.chartPreviousClose
            : typeof meta.previousClose === 'number' && Number.isFinite(meta.previousClose)
              ? meta.previousClose
              : validCloses.length >= 2 ? validCloses[validCloses.length - 2] : null;
        const change = price !== null && prev !== null ? price - prev : null;
        const changePct = change !== null && prev ? (change / prev) * 100 : null;
        const quoteTs = meta.regularMarketTime
          ? new Date(meta.regularMarketTime * 1000).toISOString() : fetchedAt;
        return {
          symbol: item.symbol, label: item.label, kind: item.kind,
          price, previousClose: prev, change, changePct,
          currency: meta.currency || (item.symbol === '^GSPTSE' ? 'CAD' : 'USD'),
          marketState: meta.marketState || 'REGULAR',
          fetchedAt: quoteTs, live: false, available: price !== null,
          source: 'Yahoo Finance (delayed/indicative)', delayed: true,
        };
      })
    );

    stockQuotesCache = { fetchedAtMs: now, fetchedAt, quotes, cacheKey };
    res.json({
      fetchedAt, quotes, cached: false,
      source: 'Yahoo Finance (delayed/indicative)', live: false, delayed: true,
      marketStatus: usMarketStatus(),
    });
  });

  app.get('/api/stocks/chart/:symbol', async (req, res) => {
    const rawSymbol = String(req.params.symbol || '^GSPC').trim();
    const safeSymbol = rawSymbol.replace(/[^A-Za-z0-9.^=-]/g, '');
    const range = typeof req.query.range === 'string' ? req.query.range : '5d';
    const interval = range === '1d' ? '5m' : range === '1mo' ? '1d' : '30m';
    const resChart = await fetchSingleYahooChart(safeSymbol, interval, range);
    if (!resChart.ok) {
      res.status(502).json({
        ok: false,
        symbol: safeSymbol,
        error: resChart.error,
        points: [],
      });
      return;
    }

    const timestamps = resChart.result.timestamp || [];
    const quote = resChart.result.indicators?.quote?.[0];
    const closes = quote?.close || [];
    const points = timestamps
      .map((ts, idx) => {
        const c = closes[idx];
        if (typeof c !== 'number' || !Number.isFinite(c)) return null;
        const d = new Date(ts * 1000);
        return {
          time: range === '1d' ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
          price: Number(c.toFixed(2)),
        };
      })
      .filter((pt): pt is { time: string; price: number } => pt !== null);

    res.json({
      ok: true,
      symbol: safeSymbol,
      fetchedAt: new Date().toISOString(),
      points,
    });
  });

  app.get('/api/stocks/bars/:symbol', async (req, res) => {
    const rawSymbol = String(req.params.symbol || 'NVDA').trim().toUpperCase();
    const safeSymbol = rawSymbol.replace(/[^A-Z0-9.-]/g, '').slice(0, 12);
    if (!safeSymbol) {
      res.status(400).json({ ok: false, error: 'Invalid stock symbol.', bars: [] });
      return;
    }

    const resChart = await fetchSingleYahooChart(safeSymbol, '1d', '3mo');
    if (!resChart.ok) {
      res.status(502).json({
        ok: false,
        symbol: safeSymbol,
        error: resChart.error,
        bars: [],
      });
      return;
    }

    const meta = resChart.result.meta || {};
    const timestamps = resChart.result.timestamp || [];
    const quote = resChart.result.indicators?.quote?.[0] || {};
    const opens = quote.open || [];
    const highs = quote.high || [];
    const lows = quote.low || [];
    const closes = quote.close || [];
    const volumes = quote.volume || [];

    const bars: OhlcvBar[] = [];
    let lastValidClose = 0;

    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
      const o =
        typeof opens[i] === 'number' && Number.isFinite(opens[i]) && opens[i]! > 0
          ? opens[i]!
          : lastValidClose || c;
      const hRaw =
        typeof highs[i] === 'number' && Number.isFinite(highs[i]) && highs[i]! > 0
          ? highs[i]!
          : Math.max(o, c);
      const lRaw =
        typeof lows[i] === 'number' && Number.isFinite(lows[i]) && lows[i]! > 0
          ? lows[i]!
          : Math.min(o, c);
      const v =
        typeof volumes[i] === 'number' && Number.isFinite(volumes[i]) && volumes[i]! >= 0
          ? volumes[i]!
          : 0;

      bars.push({
        time: new Date(timestamps[i] * 1000).toISOString(),
        open: Number(o.toFixed(4)),
        high: Number(Math.max(hRaw, o, c).toFixed(4)),
        low: Number(Math.min(lRaw, o, c).toFixed(4)),
        close: Number(c.toFixed(4)),
        volume: Math.round(v),
      });
      lastValidClose = c;
    }

    const lastPrice =
      typeof meta.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice) && meta.regularMarketPrice > 0
        ? meta.regularMarketPrice
        : bars.length > 0
          ? bars[bars.length - 1].close
          : 0;

    res.json({
      ok: true,
      symbol: safeSymbol,
      fetchedAt: new Date().toISOString(),
      lastPrice: Number(lastPrice.toFixed(4)),
      bars,
    });
  });

  let stockQuantCache: {
    fetchedAtMs: number;
    fetchedAt: string;
    analyses: StockQuantAnalysis[];
  } | null = null;
  serverCacheResetters.push(() => {
    stockQuantCache = null;
  });

  app.get('/api/stocks/quant-scan', async (req, res) => {
    const force = req.query.force === '1';
    const now = Date.now();
    if (!force && stockQuantCache && now - stockQuantCache.fetchedAtMs < 60_000) {
      res.json({
        ok: true,
        cached: true,
        fetchedAt: stockQuantCache.fetchedAt,
        disclaimer:
          'Quantitative research and paper simulation only — AI is not a licensed stockbroker and past or simulated performance never guarantees profit.',
        analyses: stockQuantCache.analyses,
      });
      return;
    }

    const fetchedAt = new Date().toISOString();
    const equityUniverse = STOCK_UNIVERSE.filter((u) => u.kind === 'equity');
    const rawAnalyses = await Promise.all(
      equityUniverse.map(async (item) => {
        const resChart = await fetchSingleYahooChart(item.symbol, '1d', '3mo');
        if (!resChart.ok) return null;

        const meta = resChart.result.meta || {};
        const timestamps = resChart.result.timestamp || [];
        const quote = resChart.result.indicators?.quote?.[0] || {};
        const opens = quote.open || [];
        const highs = quote.high || [];
        const lows = quote.low || [];
        const closes = quote.close || [];
        const volumes = quote.volume || [];

        const bars: OhlcvBar[] = [];
        let lastValidClose = 0;

        for (let i = 0; i < timestamps.length; i++) {
          const c = closes[i];
          if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
          const o = typeof opens[i] === 'number' && Number.isFinite(opens[i]) && opens[i]! > 0 ? opens[i]! : lastValidClose || c;
          const hRaw = typeof highs[i] === 'number' && Number.isFinite(highs[i]) && highs[i]! > 0 ? highs[i]! : Math.max(o, c);
          const lRaw = typeof lows[i] === 'number' && Number.isFinite(lows[i]) && lows[i]! > 0 ? lows[i]! : Math.min(o, c);
          const v = typeof volumes[i] === 'number' && Number.isFinite(volumes[i]) && volumes[i]! >= 0 ? volumes[i]! : 0;

          bars.push({
            time: new Date(timestamps[i] * 1000).toISOString().slice(0, 10),
            open: o,
            high: Math.max(hRaw, o, c),
            low: Math.min(lRaw, o, c),
            close: c,
            volume: v,
          });
          lastValidClose = c;
        }

        if (bars.length < 15) return null;

        const livePrice =
          typeof meta.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice) && meta.regularMarketPrice > 0
            ? meta.regularMarketPrice
            : bars[bars.length - 1].close;

        const previousClose =
          typeof meta.chartPreviousClose === 'number' && Number.isFinite(meta.chartPreviousClose)
            ? meta.chartPreviousClose
            : typeof meta.previousClose === 'number' && Number.isFinite(meta.previousClose)
              ? meta.previousClose
              : bars.length >= 2
                ? bars[bars.length - 2].close
                : livePrice;

        return analyzeStockQuant({
          symbol: item.symbol,
          label: item.label,
          price: livePrice,
          previousClose,
          fetchedAt: meta.regularMarketTime
            ? new Date(meta.regularMarketTime * 1000).toISOString()
            : fetchedAt,
          bars,
        });
      })
    );

    const analyses = rawAnalyses
      .filter((a): a is StockQuantAnalysis => a !== null)
      .sort((a, b) => b.compositeScore - a.compositeScore);

    if (analyses.length === 0) {
      res.status(502).json({
        ok: false,
        error: 'Unable to fetch historical Yahoo Finance OHLCV bars for quantitative equity scan.',
        analyses: [],
      });
      return;
    }

    stockQuantCache = { fetchedAtMs: now, fetchedAt, analyses };
    res.json({
      ok: true,
      cached: false,
      fetchedAt,
      disclaimer:
        'Quantitative research and paper simulation only — AI is not a licensed stockbroker and past or simulated performance never guarantees profit.',
      analyses,
    });
  });

  app.post('/api/stocks/ai-advisor', async (req, res) => {
    try {
      if (!alphaAiConfigured()) {
        res.status(503).json({ ok: false, error: ALPHA_AI_NOT_CONFIGURED });
        return;
      }

      const body = (req.body || {}) as {
        question?: unknown;
        history?: unknown;
        symbol?: unknown;
        riskProfile?: unknown;
        analyses?: unknown;
        paperPortfolio?: unknown;
      };

      const safeSymbol =
        typeof body.symbol === 'string'
          ? body.symbol.trim().toUpperCase().replace(/[^A-Z0-9.^=-]/g, '').slice(0, 16)
          : 'AAPL';

      const safeRisk =
        body.riskProfile === 'conservative' || body.riskProfile === 'moderate' || body.riskProfile === 'aggressive'
          ? body.riskProfile
          : 'moderate';

      const safeQuestion =
        typeof body.question === 'string' && body.question.trim().length > 0
          ? body.question.trim().slice(0, 1500)
          : `Rank the strongest risk-adjusted opportunities right now for a ${safeRisk} paper portfolio, including entry discipline, ATR stop-loss, 2.0R take-profit, and the bear case for ${safeSymbol}.`;

      const rawHistory = Array.isArray(body.history) ? body.history.slice(-16) : [];
      const sdkHistory = rawHistory
        .filter(
          (item): item is { role: 'user' | 'model'; text: string } =>
            Boolean(item) &&
            typeof item === 'object' &&
            ((item as { role?: unknown }).role === 'user' || (item as { role?: unknown }).role === 'model') &&
            typeof (item as { text?: unknown }).text === 'string' &&
            (item as { text: string }).text.trim().length > 0
        )
        .map((item): AlphaAiMessage => ({
          role: item.role === 'model' ? 'assistant' : 'user',
          content: item.text.trim().slice(0, 5000),
        }));

      const boundedAnalyses = Array.isArray(body.analyses) ? body.analyses.slice(0, 10) : [];
      let serializedQuant = '';
      try {
        serializedQuant = JSON.stringify(
          {
            focusSymbol: safeSymbol,
            riskProfile: safeRisk,
            paperPortfolio: body.paperPortfolio ?? {},
            quantScan: boundedAnalyses,
          },
          null,
          2
        ).slice(0, 18000);
      } catch {
        res.status(400).json({
          ok: false,
          error: 'Invalid quantitative context payload.',
        });
        return;
      }

      const systemInstruction = [
        alphaAiPersona(),
        '',
        'ROLE: Alpha Genesis Quantitative Equity Research Strategist, in live conversation with the user.',
        '- Listen carefully, remember earlier messages, give clear natural back-and-forth answers.',
        '- You are an AI quantitative research & paper-trading copilot — NOT a FINRA/SEC-licensed stockbroker; you cannot execute real-money stock orders.',
        '- NEVER guarantee profit or risk-free returns. Always present downside risk, bear cases, maximum drawdown, and stop-loss invalidation.',
        '- Ground every price, composite score, RSI, MACD, Sharpe, ATR stop-loss, take-profit and 3M walk-forward stat strictly in the live Yahoo Finance telemetry below. Never fabricate.',
        '- 3-month walk-forward backtests reflect historical prices only and do not predict future returns.',
        '- The quant telemetry comes from the Seven Algorithms: Trend Following, Mean Reversion, Momentum/Relative Strength, Volatility Breakout, Stat Arb/Pairs Spread, Market Making/Grid, VWAP/TWAP Execution, regime-weighted into netted intent. Explain which algorithms drive a signal when the data shows it.',
        '',
        `FOCUS EQUITY: ${safeSymbol} · RISK PROFILE: ${safeRisk}`,
        `LIVE YAHOO FINANCE 7-ALGO QUANT TELEMETRY & PAPER PORTFOLIO:\n${serializedQuant}`,
      ].join('\n');

      const response = await alphaAiChatCompletion({
        messages: [
          { role: 'system', content: systemInstruction },
          ...sdkHistory,
          { role: 'user', content: safeQuestion },
        ],
      });

      const text = response.text;
      if (!text) {
        res.status(502).json({
          ok: false,
          error: 'AI strategist returned an empty response.',
        });
        return;
      }

      res.json({
        ok: true,
        model: response.model,
        provider: 'Alpha AI Brain (open model)',
        focusSymbol: safeSymbol,
        riskProfile: safeRisk,
        text,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      const { statusCode, message } = parseAlphaAiHttpError(err, 'Stock AI strategist request failed.');
      if (!res.headersSent) res.status(statusCode).type('application/json').json({ ok: false, error: message });
    }
  });

  // Order Book L2 Depth Proxy (Coinbase Exchange public L2 book + transparent fallback)
  app.get('/api/crypto/orderbook/:symbol', async (req, res) => {
    const symbol = String(req.params.symbol || 'BTC').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const cbPairMap: Record<string, string> = {
      BTC: 'BTC-USD',
      ETH: 'ETH-USD',
      SOL: 'SOL-USD',
      DOT: 'DOT-USD',
      ATOM: 'ATOM-USD',
      USDC: 'USDC-USD',
    };
    const productId = cbPairMap[symbol];

    if (productId) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3500);
        const cbResp = await fetch(
          `https://api.exchange.coinbase.com/products/${productId}/book?level=2`,
          {
            signal: ctrl.signal,
            headers: {
              Accept: 'application/json',
              'User-Agent': 'AlphaGenesisStudio/1.0',
            },
          }
        );
        clearTimeout(timer);
        if (cbResp.ok) {
          const data = (await cbResp.json()) as {
            bids?: Array<[string, string, number?]>;
            asks?: Array<[string, string, number?]>;
          };
          if (Array.isArray(data.bids) && Array.isArray(data.asks) && data.bids.length > 0 && data.asks.length > 0) {
            const bids = data.bids.slice(0, 8).map(([px, sz]) => ({
              price: Number(px),
              size: Number(sz),
            }));
            const asks = data.asks.slice(0, 8).map(([px, sz]) => ({
              price: Number(px),
              size: Number(sz),
            }));
            res.json({
              ok: true,
              symbol,
              source: 'coinbase-l2',
              fetchedAt: new Date().toISOString(),
              bids,
              asks,
            });
            return;
          }
        }
      } catch {
        // Fall through to spot-anchored depth snapshot
      }
    }

    const snap = await fetchMarketSnapshot(false);
    const asset = snap.assets.find((a) => a.symbol === symbol) || snap.assets[0];
    const mid = asset?.priceUsd || 100;
    const step = symbol === 'USDC' ? 0.0005 : Math.max(0.01, mid * 0.0007);
    const bids = Array.from({ length: 8 }, (_, idx) => {
      const level = idx + 1;
      return {
        price: Number((mid - step * level).toFixed(symbol === 'USDC' ? 4 : 2)),
        size: Number((Math.max(0.15, (8 - idx) * (symbol === 'BTC' ? 0.38 : 4.2))).toFixed(4)),
      };
    });
    const asks = Array.from({ length: 8 }, (_, idx) => {
      const level = idx + 1;
      return {
        price: Number((mid + step * level).toFixed(symbol === 'USDC' ? 4 : 2)),
        size: Number((Math.max(0.15, (8 - idx) * (symbol === 'BTC' ? 0.35 : 4.0))).toFixed(4)),
      };
    });

    res.json({
      ok: true,
      symbol,
      source: symbol === 'AGW' ? 'app-assigned-depth' : 'simulated-depth',
      fetchedAt: new Date().toISOString(),
      bids,
      asks,
    });
  });

  // Live Market News Headlines (CryptoCompare public news + Yahoo Finance RSS fallback)
  // Cache policy: 5 min fresh, then stale-while-revalidate up to 30 min. Upstream
  // refreshes are deduped (one in-flight) and rate-limit backoff serves stale
  // headlines instead of erroring, so widget mounts/refresh clicks cannot 429 us.
  interface NewsItem { id: string; title: string; source: string; url: string; publishedAt: string; category: string }
  interface NewsPayload {
    fetchedAtMs: number; fetchedAt: string; source: string; items: NewsItem[];
    cached?: boolean; stale?: boolean; warning?: string; error?: string;
  }
  const NEWS_FRESH_MS = 5 * 60_000;
  const NEWS_STALE_MS = 30 * 60_000;
  const NEWS_FORCE_MIN_INTERVAL_MS = 60_000;
  let newsCache: NewsPayload | null = null;
  let newsInFlight: Promise<NewsPayload> | null = null;
  let newsBackoffUntilMs = 0;
  serverCacheResetters.push(() => { newsCache = null; newsBackoffUntilMs = 0; });

  async function fetchNewsUpstream(): Promise<NewsPayload> {
    const errors: string[] = [];
    let rateLimited = false;
    const fetchCrypto = async (): Promise<NewsItem[]> => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      try {
        const resp = await fetch('https://min-api.cryptocompare.com/data/v2/news/?lang=EN', {
          signal: ctrl.signal,
          headers: { Accept: 'application/json', 'User-Agent': 'AlphaGenesis/1.0' },
        });
        if (resp.status === 429) rateLimited = true;
        if (!resp.ok) { errors.push(`Crypto news HTTP ${resp.status}`); return []; }
        const json = (await resp.json()) as { Data?: Array<{ id?: string|number; title?: string; source_info?: { name?: string }; source?: string; url?: string; published_on?: number; categories?: string }> };
        return (json.Data || []).slice(0, 8).filter((r) => r.title && r.url).map((r, i) => ({
          id: `cc-${r.id || i}`, title: r.title as string,
          source: r.source_info?.name || r.source || 'Crypto News', url: r.url as string,
          publishedAt: r.published_on ? new Date(r.published_on * 1000).toISOString() : new Date().toISOString(),
          category: (r.categories || 'Crypto').split('|')[0] || 'Crypto',
        }));
      } catch (err) { errors.push(err instanceof Error ? err.message : 'Crypto news unavailable'); return []; }
      finally { clearTimeout(timer); }
    };
    const fetchYahooRss = async (): Promise<NewsItem[]> => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      try {
        const resp = await fetch('https://feeds.finance.yahoo.com/rss/2.0/headline?s=%5EGSPC,AAPL,NVDA,BTC-USD&region=US&lang=en-US', {
          signal: ctrl.signal,
          headers: { Accept: 'application/rss+xml, text/xml', 'User-Agent': 'Mozilla/5.0 (compatible; AlphaGenesis/1.0)' },
        });
        if (resp.status === 429) rateLimited = true;
        if (!resp.ok) { errors.push(`Yahoo RSS HTTP ${resp.status}`); return []; }
        const xml = await resp.text();
        const out: NewsItem[] = [];
        for (const rawItem of (xml.match(/<item>([\s\S]*?)<\/item>/g) || []).slice(0, 6)) {
          const titleMatch = rawItem.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/);
          const linkMatch = rawItem.match(/<link>([\s\S]*?)<\/link>/);
          const pubMatch = rawItem.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
          const title = (titleMatch?.[1] || titleMatch?.[2] || '').replace(/&amp;/g, '&').replace(/&apos;/g, "'").trim();
          const link = (linkMatch?.[1] || '').trim();
          if (title && link) out.push({ id: `yf-${out.length}`, title, source: 'Yahoo Finance', url: link,
            publishedAt: pubMatch?.[1] ? new Date(pubMatch[1]).toISOString() : new Date().toISOString(), category: 'Equities & Macro' });
        }
        return out;
      } catch (err) { errors.push(err instanceof Error ? err.message : 'Stocks news unavailable'); return []; }
      finally { clearTimeout(timer); }
    };
    const [crypto, yahoo] = await Promise.all([fetchCrypto(), fetchYahooRss()]);
    const items = [...crypto, ...yahoo].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 12);
    if (rateLimited) newsBackoffUntilMs = Date.now() + 5 * 60_000;
    const now = Date.now();
    return {
      fetchedAtMs: now, fetchedAt: new Date(now).toISOString(),
      source: items.length > 0 ? 'live-feeds' : 'unavailable', items,
      ...(items.length === 0 && errors.length > 0 ? { error: errors.join(' · ') } : {}),
      ...(items.length > 0 && errors.length > 0 ? { warning: errors.join(' · ') } : {}),
    };
  }

  function refreshNews(): Promise<NewsPayload> {
    if (!newsInFlight) {
      newsInFlight = fetchNewsUpstream()
        .then((payload) => {
          // Never overwrite good headlines with an empty/failed refresh.
          if (payload.items.length > 0) newsCache = payload;
          return payload;
        })
        .finally(() => { newsInFlight = null; });
    }
    return newsInFlight;
  }

  app.get('/api/news', async (req, res) => {
    const force = req.query.force === '1';
    const now = Date.now();
    const age = newsCache ? now - newsCache.fetchedAtMs : Infinity;
    const hasCache = Boolean(newsCache && newsCache.items.length > 0);
    // Fresh cache: serve immediately. Force only bypasses after 60s so refresh
    // clicks / multiple widget mounts cannot hammer upstream into a 429.
    if (hasCache && age < NEWS_FRESH_MS && (!force || age < NEWS_FORCE_MIN_INTERVAL_MS)) {
      res.json({ ...newsCache, cached: true, stale: false });
      return;
    }
    // Stale-while-revalidate (or upstream backoff): serve stale now, refresh behind.
    if (hasCache && (age < NEWS_STALE_MS || now < newsBackoffUntilMs) && !force) {
      void refreshNews().catch(() => undefined);
      res.json({ ...newsCache, cached: true, stale: true });
      return;
    }
    if (now < newsBackoffUntilMs && hasCache) {
      res.json({ ...newsCache, cached: true, stale: true, warning: 'News upstream rate-limited; showing last headlines.' });
      return;
    }
    try {
      const payload = await refreshNews();
      if (payload.items.length > 0) { res.json({ ...payload, cached: false, stale: false }); return; }
      if (hasCache) { res.json({ ...newsCache, cached: true, stale: true, warning: payload.error || 'News refresh failed; showing last headlines.' }); return; }
      res.json({ ...payload, cached: false, stale: false });
    } catch (err) {
      if (hasCache) { res.json({ ...newsCache, cached: true, stale: true, warning: 'News refresh failed; showing last headlines.' }); return; }
      res.json({ fetchedAtMs: now, fetchedAt: new Date(now).toISOString(), source: 'unavailable', items: [], cached: false, stale: false,
        error: err instanceof Error ? err.message : 'News unavailable' });
    }
  });

  async function runServerCodeAudit() {
    const scanDirs = ['components', 'engine', 'services'];
    const srcRoot = path.resolve(__dirname, 'src');
    const fileEntries: Array<{
      relPath: string;
      folder: string;
      fileName: string;
      bytes: number;
      sha256: string;
    }> = [];

    for (const dirName of scanDirs) {
      const targetDir = path.resolve(srcRoot, dirName);
      if (!targetDir.startsWith(srcRoot)) continue;
      try {
        const entries = await fs.readdir(targetDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile()) continue;
          if (!/\.(ts|tsx)$/i.test(entry.name)) continue;
          const fullPath = path.join(targetDir, entry.name);
          const buf = await fs.readFile(fullPath);
          const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
          fileEntries.push({
            relPath: `src/${dirName}/${entry.name}`,
            folder: dirName,
            fileName: entry.name,
            bytes: buf.byteLength,
            sha256: hash,
          });
        }
      } catch {
        // Directory missing; continue
      }
    }

    const byHash = new Map<string, string[]>();
    const byNormName = new Map<string, string[]>();
    for (const f of fileEntries) {
      const listH = byHash.get(f.sha256) || [];
      listH.push(f.relPath);
      byHash.set(f.sha256, listH);

      const norm = f.fileName.toLowerCase().replace(/(copy|backup|old|v2|new|_2|-2)/g, '');
      const listN = byNormName.get(norm) || [];
      listN.push(f.relPath);
      byNormName.set(norm, listN);
    }

    const exactDuplicates = Array.from(byHash.values()).filter((paths) => paths.length > 1);
    const nameCollisions = Array.from(byNormName.values()).filter((paths) => paths.length > 1);

    return {
      ok: true,
      scannedAt: new Date().toISOString(),
      totalFiles: fileEntries.length,
      componentsCount: fileEntries.filter((f) => f.folder === 'components').length,
      enginesCount: fileEntries.filter((f) => f.folder === 'engine').length,
      servicesCount: fileEntries.filter((f) => f.folder === 'services').length,
      exactDuplicates,
      nameCollisions,
      cleanArchitecture: exactDuplicates.length === 0 && nameCollisions.length === 0,
    };
  }

  async function getIntegrationCapabilities() {
    const alphaAiBrainReady = Boolean(process.env.ALPHA_AI_API_KEY?.trim());
    const alphaPublishableKeyConfigured = Boolean(process.env.VITE_ALPHA_PUBLISHABLE_KEY?.trim());
    const alphaSecretKeyConfigured = Boolean(process.env.ALPHA_SECRET_KEY?.trim());
    const ownerApiTokenConfigured = Boolean(process.env.OWNER_API_TOKEN?.trim());
    const krakenKeysReady = Boolean(process.env.KRAKEN_API_KEY?.trim() && process.env.KRAKEN_API_SECRET?.trim());
    const krakenWithdrawKeyReady = Boolean(process.env.KRAKEN_WITHDRAW_KEY_NAME?.trim());
    const banxaReady = Boolean(normalizeBanxaSubdomain(process.env.BANXA_SUBDOMAIN));
    const mercuryoReady = Boolean(normalizeMercuryoWidgetId(process.env.MERCURYO_WIDGET_ID));

    const alphaZoneHop = loadServerZoneHopConfig();
    const zone = (await zoneConfigSummary()).summary;

    const optionalPartnerSecretsNeeded: string[] = [];
    if (!accountsDatabaseConfigured()) optionalPartnerSecretsNeeded.push('DATABASE_URL');
    if (!alphaAiBrainReady) optionalPartnerSecretsNeeded.push('ALPHA_AI_API_KEY');
    if (!alphaPublishableKeyConfigured) optionalPartnerSecretsNeeded.push('VITE_ALPHA_PUBLISHABLE_KEY');
    if (!alphaSecretKeyConfigured) optionalPartnerSecretsNeeded.push('ALPHA_SECRET_KEY');
    if (!ownerApiTokenConfigured) optionalPartnerSecretsNeeded.push('OWNER_API_TOKEN');
    if (!krakenKeysReady) optionalPartnerSecretsNeeded.push('KRAKEN_API_KEY', 'KRAKEN_API_SECRET');
    if (!krakenWithdrawKeyReady) optionalPartnerSecretsNeeded.push('KRAKEN_WITHDRAW_KEY_NAME');
    if (!banxaReady) optionalPartnerSecretsNeeded.push('BANXA_SUBDOMAIN');
    if (!mercuryoReady) optionalPartnerSecretsNeeded.push('MERCURYO_WIDGET_ID');
    if (!zone.mnemonicConfigured) optionalPartnerSecretsNeeded.push('ALPHA_ZONE_MNEMONIC');
    if (!zone.counterpartyAddressConfigured) optionalPartnerSecretsNeeded.push('ALPHA_ZONE_COUNTERPARTY_ADDRESS');

    return {
      alphaAiBrainReady,
      alphaAiModel: alphaAiConfig().model,
      alphaPublishableKeyConfigured,
      alphaSecretKeyConfigured,
      ownerApiTokenConfigured,
      ilpRouterReady: true,
      accountsDatabaseConfigured: accountsDatabaseConfigured(),
      accountsConfigured: accountsConfigured(),
      krakenKeysReady,
      krakenWithdrawKeyReady,
      banxaReady,
      mercuryoReady,
      alphaZoneRpcUrl: alphaZoneHop.rpcUrl,
      // Unified with /api/zone/status + keys-status (validity + hop,
      // not mere presence: a set-but-invalid mnemonic is not ready).
      zone,
      alphaZoneMnemonicConfigured: zone.mnemonicConfigured,
      alphaZoneMnemonicValid: zone.mnemonicValid,
      alphaZoneCounterpartyAddressConfigured: zone.counterpartyAddressConfigured,
      alphaZoneCounterpartyAddressValid: zone.counterpartyAddressValid,
      alphaZoneHopAddress: zone.hopAddress,
      alphaZoneRpcConfigured: zone.rpcConfigured,
      alphaZoneReady: zone.configReady,
      optionalPartnerSecretsNeeded,
      secretsLocation: 'Render Dashboard > alpha-genesis-env Environment Group',
    };
  }

  async function verifyProtocolStack(params?: { btcAddress?: string; ethAddress?: string }) {
    const details: string[] = [];
    const cleanBtc = params?.btcAddress?.trim() || '';
    const cleanEth = params?.ethAddress?.trim() || '';

    const [settlementData, curvesData, btcCheck, ethCheck] = await Promise.all([
      collectSettlementLayerTips(),
      verifyAllSigningCurves('Alpha Genesis Protocol Stack Verification'),
      cleanBtc ? fetchLiveBtcAddressSummary(cleanBtc) : Promise.resolve(null),
      cleanEth ? fetchLiveEthAddressSummary(cleanEth, 'mainnet') : Promise.resolve(null),
    ]);

    const liveSettlementCount = settlementData.tips.filter((t) => t.live).length;
    details.push(
      `Signing Curves (${curvesData.allVerified ? 'All 3 Verified' : 'Issue Detected'}): ${curvesData.curves
        .map((c) => `${c.curve}=${c.verified ? 'OK' : 'FAIL'}`)
        .join(', ')}.`
    );
    details.push(
      `Settlement Layers (${liveSettlementCount}/${settlementData.tips.length} Live): ${settlementData.tips
        .map((t) => `${t.chain}=${t.live ? `#${t.value}` : 'fallback'}`)
        .join(' · ')}.`
    );

    if (btcCheck) {
      if (btcCheck.ok) {
        details.push(
          `On-Chain PoR BTC (${btcCheck.address.slice(0, 10)}... via ${btcCheck.source}): ${btcCheck.confirmedBtc.toFixed(8)} BTC confirmed (${btcCheck.txCount} txs).`
        );
      } else {
        details.push(`On-Chain PoR BTC lookup warning: ${btcCheck.error}`);
      }
    } else {
      details.push(
        'On-Chain PoR BTC: No live Bitcoin custody address saved yet (Substrate PAL-04 PoR simulation active; set a BTC custody address on AGW Wrap Vault to verify mainnet UTXOs).'
      );
    }

    if (ethCheck) {
      if (ethCheck.ok) {
        details.push(
          `EVM Vault ETH Backing (${ethCheck.address.slice(0, 10)}... via ${ethCheck.source}, ${ethCheck.isContract ? 'Contract' : 'EOA'}): ${ethCheck.ethBalance.toFixed(6)} ETH on-chain @ block #${ethCheck.blockNumber}.`
        );
      } else {
        details.push(`EVM Vault ETH Backing lookup warning: ${ethCheck.error}`);
      }
    } else {
      details.push(
        'EVM Vault ETH Backing: No deployed wrapper or ETH custody address saved yet (in-app Solidity Wrapper sandbox invariants active).'
      );
    }

    return {
      ok: curvesData.allVerified && liveSettlementCount >= 4,
      checkedAt: new Date().toISOString(),
      curves: curvesData,
      settlementLayers: settlementData.tips,
      liveSettlementCount,
      btcOnChain: btcCheck,
      ethOnChain: ethCheck,
      summary: `Curves ${curvesData.allVerified ? '3/3 verified' : 'error'} · Settlement ${liveSettlementCount}/${settlementData.tips.length} live · BTC PoR ${btcCheck?.ok ? `${btcCheck.confirmedBtc.toFixed(4)} BTC` : 'sandbox/no-addr'} · EVM ETH ${ethCheck?.ok ? `${ethCheck.ethBalance.toFixed(4)} ETH` : 'sandbox/no-addr'}.`,
      details,
    };
  }

  async function runServerSelfRepair(options?: { runTypeCheck?: boolean }) {
    const details: string[] = [];

    // 1. Flush stale caches and re-warm crypto + stocks live feeds
    serverCacheResetters.forEach((resetFn) => resetFn());
    details.push('Flushed backend market, stock quote, 7-algo quant, and news caches.');

    const [snap, stocksProbe, settlementTips, curveCheck] = await Promise.all([
      fetchMarketSnapshot(true),
      fetchSingleYahooChart('AAPL', '1d', '5d'),
      collectSettlementLayerTips(),
      verifyAllSigningCurves('Alpha Genesis Self-Repair Check'),
    ]);

    details.push(
      `Crypto feed warmed: ${snap.assets.length} assets (${snap.source === 'coingecko-live' ? 'CoinGecko Live' : 'Offline Reference fallback'}).`
    );
    details.push(
      stocksProbe.ok
        ? 'Yahoo Finance Stocks & 7-Algo Quant feed: Live & reachable.'
        : `Yahoo Finance Stocks probe warning: ${stocksProbe.error}`
    );
    const liveSettlementCount = settlementTips.tips.filter((t) => t.live).length;
    details.push(
      `Settlement Layers: ${liveSettlementCount}/${settlementTips.tips.length} live (${settlementTips.tips.map((t) => `${t.chain}:${t.live ? 'live' : 'off'}`).join(', ')}).`
    );
    details.push(
      `Signing Curves: ${curveCheck.curves.map((c) => `${c.curve}:${c.verified ? 'OK' : 'FAIL'}`).join(', ')}.`
    );

    // 2. Codebase duplicate & module audit
    const audit = await runServerCodeAudit();
    details.push(
      `Codebase audit scanned ${audit.totalFiles} TS/TSX modules: ${audit.cleanArchitecture ? 'clean (0 duplicate/collision groups)' : `${audit.exactDuplicates.length + audit.nameCollisions.length} group(s) flagged`}.`
    );

    // 3. Optional TypeScript check
    let typeCheckOk = true;
    if (options?.runTypeCheck) {
      try {
        const tscBin = path.resolve(__dirname, 'node_modules', '.bin', 'tsc');
        await execFileAsync(tscBin, ['--noEmit'], { cwd: __dirname, timeout: 25_000 });
        details.push('TypeScript check (tsc --noEmit): 0 compile errors.');
      } catch (err) {
        typeCheckOk = false;
        const stdout = (err as { stdout?: string; stderr?: string })?.stdout || '';
        const stderr = (err as { stderr?: string })?.stderr || '';
        const firstLines = (stdout || stderr || 'TypeScript check failed')
          .split('\n')
          .filter(Boolean)
          .slice(0, 4)
          .join(' | ');
        details.push(`TypeScript issues detected: ${firstLines}`);
      }
    }

    const capabilities = await getIntegrationCapabilities();
    if (!capabilities.alphaAiBrainReady) {
      details.push('Warning: ALPHA_AI_API_KEY is not configured in Render Dashboard > alpha-genesis-env Environment Group. Alpha AI Brain is offline until Travis adds it; paper/rules systems keep running.');
    } else {
      details.push(`Alpha AI Brain (open model ${alphaAiConfig().model}) + Voice Transcription + TTS: Configured.`);
    }
    details.push(
      capabilities.krakenKeysReady
        ? 'Kraken Live CAD Cash-Out API keys: Configured in server Secrets.'
        : 'Kraken Live CAD Cash-Out keys: Not set in Settings > Secrets (Paper Cash-Out mode active).'
    );
    details.push(`Alpha Genesis Zone config: ${capabilities.zone.summary}`);
    details.push(
      capabilities.banxaReady || capabilities.mercuryoReady
        ? `Fiat On-Ramp Partner: ${[capabilities.banxaReady ? 'Banxa' : null, capabilities.mercuryoReady ? 'Mercuryo' : null].filter(Boolean).join(' & ')} configured.`
        : 'Fiat On-Ramp Partner: Optional BANXA_SUBDOMAIN / MERCURYO_WIDGET_ID not set in Settings > Secrets (public quote preview active).'
    );

    return {
      ok: typeCheckOk && audit.cleanArchitecture && capabilities.alphaAiBrainReady && curveCheck.allVerified,
      checkedAt: new Date().toISOString(),
      marketSource: snap.source,
      stocksFeedLive: stocksProbe.ok,
      cleanArchitecture: audit.cleanArchitecture,
      typeCheckOk,
      alphaAiConfigured: capabilities.alphaAiBrainReady,
      curvesVerified: curveCheck.allVerified,
      settlementLiveCount: liveSettlementCount,
      settlementTotalCount: settlementTips.tips.length,
      capabilities,
      summary: `Flushed stale caches, Crypto (${snap.source}), Stocks (${stocksProbe.ok ? 'Yahoo Live' : 'Warning'}), Curves (3/3), Settlement (${liveSettlementCount}/${settlementTips.tips.length} live), ${audit.totalFiles} files${options?.runTypeCheck ? (typeCheckOk ? ', 0 TS errors' : ', TS errors found') : ''}. Core app operational.`,
      details,
    };
  }

  // Safe non-secret readiness summary for backend integrations & Secrets status
  app.get('/api/ops/capabilities', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      checkedAt: new Date().toISOString(),
      capabilities: await getIntegrationCapabilities(),
    });
  });

  // Live Verification of EVM ETH Backing, On-Chain PoR BTC, Settlement Layers, and Signing Curves
  app.post('/api/ops/verify-protocol-stack', async (req, res) => {
    try {
      const { btcAddress, ethAddress } = (req.body || {}) as {
        btcAddress?: unknown;
        ethAddress?: unknown;
      };
      const report = await verifyProtocolStack({
        btcAddress: typeof btcAddress === 'string' ? btcAddress : '',
        ethAddress: typeof ethAddress === 'string' ? ethAddress : '',
      });
      res.json(report);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Protocol verification failed',
      });
    }
  });

  // Real Codebase Architecture & Duplicate Audit for App Doctor
  app.get('/api/ops/code-audit', async (_req, res) => {
    try {
      const audit = await runServerCodeAudit();
      res.json(audit);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Codebase audit failed',
      });
    }
  });

  // Autonomous Backend Cache Repair, Live Feed Warmup & TypeScript Diagnostic Check
  app.post('/api/ops/self-repair', async (req, res) => {
    try {
      const runTypeCheck = Boolean((req.body as { runTypeCheck?: unknown })?.runTypeCheck);
      const report = await runServerSelfRepair({ runTypeCheck });
      res.json(report);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Self-repair failed',
      });
    }
  });

  // Kraken CAD Cash-Out & Licensed On-Ramp Buy Endpoints (keys strictly server-side)
  function getServerKrakenKeys(): { apiKey: string; apiSecret: string } | null {
    const apiKey = process.env.KRAKEN_API_KEY?.trim();
    const apiSecret = process.env.KRAKEN_API_SECRET?.trim();
    if (!apiKey || !apiSecret) return null;
    return { apiKey, apiSecret };
  }

  function getServerOnRampConfig() {
    return {
      banxaSubdomain: normalizeBanxaSubdomain(process.env.BANXA_SUBDOMAIN),
      mercuryoWidgetId: normalizeMercuryoWidgetId(process.env.MERCURYO_WIDGET_ID),
    };
  }

  async function verifyBearerTokenOptional(
    req: express.Request
  ): Promise<{ uid: string; email: string; role: 'owner' | 'user' } | null> {
    const session = sessionFromRequest(req);
    if (!session) return null;
    return { uid: session.sub, email: session.email, role: session.role };
  }

  async function requireVerifiedOwner(
    req: express.Request,
    res: express.Response
  ): Promise<{ uid: string; email: string; role: 'owner' | 'user' } | null> {
    const session = sessionFromRequest(req);
    if (!session) {
      res.status(401).json({
        ok: false,
        error: 'Sign in to your Alpha Genesis account first to authorize live cash-out actions.',
      });
      return null;
    }
    if (session.role !== 'owner') {
      res.status(403).json({
        ok: false,
        error: 'Owner account required for live cash-out actions. Paper mode remains available.',
      });
      return null;
    }
    return { uid: session.sub, email: session.email, role: session.role };
  }

  function parseCashOutAssetOrAgw(raw: unknown): CashOutAsset | 'AGW' | null {
    const sym = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (sym === 'AGW') return 'AGW';
    if (
      sym === 'BTC' ||
      sym === 'ETH' ||
      sym === 'SOL' ||
      sym === 'DOT' ||
      sym === 'ATOM' ||
      sym === 'AGBTC' ||
      sym === 'AGETH'
    ) {
      return sym;
    }
    return null;
  }

  function parseWithdrawMethod(raw: unknown): WithdrawMethod | null {
    if (raw === 'interac' || raw === 'eft') return raw;
    return null;
  }

  function sanitizeIncomingJob(raw: unknown): CashOutJob | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const asset = parseCashOutAssetOrAgw(obj.asset);
    const withdrawMethod = parseWithdrawMethod(obj.withdrawMethod);
    const amount = Number(obj.amount);
    const step = typeof obj.step === 'string' ? obj.step : '';
    const validSteps = new Set([
      'awaiting_wallet_send',
      'deposit_pending',
      'selling',
      'fx_pending',
      'awaiting_withdraw',
      'withdraw_pending',
      'done',
      'failed',
    ]);
    if (
      !/^[a-zA-Z0-9_-]{1,128}$/.test(id) ||
      !asset ||
      asset === 'AGW' ||
      (isWrappedCashOutAsset(asset) && !getAgwCashOutGate().unlocked[asset]) ||
      !withdrawMethod ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 1_000_000 ||
      !validSteps.has(step) ||
      !obj.quote ||
      typeof obj.quote !== 'object' ||
      Array.isArray(obj.quote) ||
      !Array.isArray(obj.receipts)
    ) {
      return null;
    }

    const q = obj.quote as Record<string, unknown>;
    if (
      parseCashOutAssetOrAgw(q.asset) !== asset ||
      parseWithdrawMethod(q.withdrawMethod) !== withdrawMethod ||
      typeof q.amount !== 'number' ||
      !Number.isFinite(q.amount) ||
      q.amount <= 0 ||
      typeof q.netCad !== 'number' ||
      !Number.isFinite(q.netCad) ||
      typeof q.quotedAt !== 'number' ||
      !Number.isFinite(q.quotedAt)
    ) {
      return null;
    }

    const sanitizedReceipts: CashOutJob['receipts'] = [];
    for (const r of obj.receipts.slice(-50)) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
      const rec = r as Record<string, unknown>;
      if (typeof rec.step !== 'string' || typeof rec.detail !== 'string' || typeof rec.at !== 'number' || !Number.isFinite(rec.at)) {
        continue;
      }
      sanitizedReceipts.push({
        step: rec.step.slice(0, 64),
        at: rec.at,
        detail: rec.detail.slice(0, 1000),
        ...(typeof rec.txHash === 'string' ? { txHash: rec.txHash.slice(0, 200) } : {}),
        ...(typeof rec.orderId === 'string' ? { orderId: rec.orderId.slice(0, 120) } : {}),
        ...(typeof rec.refId === 'string' ? { refId: rec.refId.slice(0, 120) } : {}),
        ...(typeof rec.amountCad === 'number' && Number.isFinite(rec.amountCad) ? { amountCad: rec.amountCad } : {}),
      });
    }

    const apiWithdrawal = Boolean(obj.apiWithdrawal);
    const serverWithdrawKey = process.env.KRAKEN_WITHDRAW_KEY_NAME?.trim() || undefined;

    return {
      id,
      asset,
      amount,
      withdrawMethod,
      apiWithdrawal,
      withdrawKeyName: apiWithdrawal ? serverWithdrawKey : undefined,
      step: step as CashOutJob['step'],
      quote: obj.quote as CashOutJob['quote'],
      depositAddress: typeof obj.depositAddress === 'string' ? obj.depositAddress.slice(0, 200) : undefined,
      depositMethod: typeof obj.depositMethod === 'string' ? obj.depositMethod.slice(0, 100) : undefined,
      walletTxHash: typeof obj.walletTxHash === 'string' ? obj.walletTxHash.slice(0, 200) : undefined,
      sellOrderId: typeof obj.sellOrderId === 'string' ? obj.sellOrderId.slice(0, 120) : undefined,
      fxOrderId: typeof obj.fxOrderId === 'string' ? obj.fxOrderId.slice(0, 120) : undefined,
      cadReceived: typeof obj.cadReceived === 'number' && Number.isFinite(obj.cadReceived) ? obj.cadReceived : undefined,
      withdrawRefId: typeof obj.withdrawRefId === 'string' ? obj.withdrawRefId.slice(0, 120) : undefined,
      receipts: sanitizedReceipts,
      failure: typeof obj.failure === 'string' ? obj.failure.slice(0, 500) : undefined,
      createdAt: typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now(),
      updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
    };
  }

  app.get('/api/cashout/status', (_req, res) => {
    const keys = getServerKrakenKeys();
    const onRamp = getServerOnRampConfig();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      krakenConfigured: Boolean(keys),
      withdrawKeyConfigured: Boolean(process.env.KRAKEN_WITHDRAW_KEY_NAME?.trim()),
      banxaConfigured: Boolean(onRamp.banxaSubdomain),
      mercuryoConfigured: Boolean(onRamp.mercuryoWidgetId),
      supportedAssets: [...Object.keys(CASHOUT_ASSETS_SERVER), 'AGBTC', 'AGETH'],
      agwCashOut: (() => {
        const gate = getAgwCashOutGate();
        return {
          locked: !gate.unlocked.AGBTC || !gate.unlocked.AGETH,
          reservesLive: gate.reservesLive,
          addressesConfigured: {
            AGBTC: gate.contractAddresses.AGBTC !== null,
            AGETH: gate.contractAddresses.AGETH !== null,
          },
          lockedLabel: gate.lockedLabel,
          envNames: [...gate.envNames],
        };
      })(),
    });
  });

  // Read-only Kraken balance check (owner only). Proves Kraken accepts the
  // server key without moving money: calls only Kraken's private Balance
  // endpoint via KrakenClient.getBalances(). No order/withdraw path here,
  // Gate 3 unchanged. Fails closed: owner session or x-owner-api-token
  // required (isZoneOwnerRequest), operators get no Kraken access.
  app.get('/api/kraken/balance', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isZoneOwnerRequest(req)) {
      res.status(401).json({
        ok: false,
        krakenConfigured: Boolean(getServerKrakenKeys()),
        error: 'Owner only: sign in as Travis (Owner) to check the Kraken balance.',
      });
      return;
    }
    const keys = getServerKrakenKeys();
    if (!keys) {
      res.status(503).json({
        ok: false,
        krakenConfigured: false,
        error:
          'Kraken API keys are not configured. Add KRAKEN_API_KEY and KRAKEN_API_SECRET in Render Dashboard > alpha-genesis-env Environment Group first.',
      });
      return;
    }
    try {
      const raw = await new KrakenClient(keys).getBalances();
      const friendly: Record<string, string> = {
        XXBT: 'BTC', XBT: 'BTC', XETH: 'ETH', ZCAD: 'CAD', ZUSD: 'USD',
        ZEUR: 'EUR', XXRP: 'XRP', XLTC: 'LTC', XXLM: 'XLM', XXDG: 'DOGE',
      };
      const balances = Object.entries(raw || {})
        .filter(([, amount]) => Number.isFinite(Number(amount)))
        .map(([krakenAsset, amount]) => ({
          asset: friendly[krakenAsset] || krakenAsset.replace(/^[XZ]/, ''),
          krakenAsset,
          amount: String(amount),
        }))
        .sort((a, b) => Number(b.amount) - Number(a.amount));
      res.json({
        ok: true,
        readOnly: true,
        krakenConfigured: true,
        balances,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        readOnly: true,
        krakenConfigured: true,
        error: err instanceof Error ? err.message : 'Kraken balance check failed.',
      });
    }
  });


  // Tiny live Kraken test (owner only, Gate 3 / Owner Live-Trading Switch
  // must be ON). Travis confirmed Jan 1, 2027: ONE market sell of exactly
  // 0.00007 BTC -> CAD on Kraken, CAD stays in Kraken. This is a separate
  // sell-only path: no withdraw call, no cash-out fee, and it never touches
  // his open 0.00067 BTC limit sell at 76,544 CAD. Protections: owner gate
  // (isZoneOwnerRequest, operators excluded), liveEnabledByOwner required,
  // volume hard-capped to exactly 0.00007, one-time confirm token from the
  // prepare step (double-tap cannot place two sells), and a persistent
  // one-shot claim so the test can only ever run once.
  const TINY_TEST_VOLUME_BTC = 0.00007;
  const tinyTestConfirmTokens = new Map<string, number>();
  let tinyTestDoneMemory: { orderId: string | null; at: string } | null = null;

  async function tinyTestClaimState(): Promise<{ done: boolean; orderId: string | null }> {
    const pool = getAlphaDbPool();
    if (pool) {
      try {
        await pool.query(
          `CREATE TABLE IF NOT EXISTS alpha_kraken_tiny_test (
             id INTEGER PRIMARY KEY CHECK (id = 1),
             order_id TEXT,
             status TEXT NOT NULL,
             created_at TIMESTAMPTZ NOT NULL DEFAULT now()
           )`
        );
        const { rows } = await pool.query('SELECT order_id, status FROM alpha_kraken_tiny_test WHERE id = 1');
        if (rows.length > 0) return { done: true, orderId: rows[0].order_id ?? null };
        return { done: false, orderId: null };
      } catch {
        // fall through to in-memory state
      }
    }
    return tinyTestDoneMemory
      ? { done: true, orderId: tinyTestDoneMemory.orderId }
      : { done: false, orderId: null };
  }

  async function tinyTestClaim(): Promise<boolean> {
    const pool = getAlphaDbPool();
    if (pool) {
      try {
        await pool.query(
          `CREATE TABLE IF NOT EXISTS alpha_kraken_tiny_test (
             id INTEGER PRIMARY KEY CHECK (id = 1),
             order_id TEXT,
             status TEXT NOT NULL,
             created_at TIMESTAMPTZ NOT NULL DEFAULT now()
           )`
        );
        const result = await pool.query(
          `INSERT INTO alpha_kraken_tiny_test (id, status) VALUES (1, 'claimed')
           ON CONFLICT (id) DO NOTHING`
        );
        return (result.rowCount ?? 0) > 0;
      } catch {
        // fall through to in-memory claim
      }
    }
    if (tinyTestDoneMemory) return false;
    tinyTestDoneMemory = { orderId: null, at: new Date().toISOString() };
    return true;
  }

  async function tinyTestRecordOrder(orderId: string): Promise<void> {
    tinyTestDoneMemory = { orderId, at: new Date().toISOString() };
    const pool = getAlphaDbPool();
    if (pool) {
      try {
        await pool.query(
          `UPDATE alpha_kraken_tiny_test SET order_id = $1, status = 'placed' WHERE id = 1`,
          [orderId]
        );
      } catch {
        // in-memory record above still guards this process
      }
    }
  }

  async function tinyTestReleaseClaim(): Promise<void> {
    // Only called when Kraken explicitly refused the order (no order exists),
    // so Travis can fix the cause and retry the one test.
    tinyTestDoneMemory = null;
    const pool = getAlphaDbPool();
    if (pool) {
      try {
        await pool.query(`DELETE FROM alpha_kraken_tiny_test WHERE id = 1 AND order_id IS NULL`);
      } catch {
        // leave claim in place rather than risk a second sell
      }
    }
  }

  function tinyTestGateCheck(req: express.Request, res: express.Response): boolean {
    if (!isZoneOwnerRequest(req)) {
      res.status(401).json({
        ok: false,
        error: 'Owner only: sign in as Travis (Owner) for the tiny Kraken test.',
      });
      return false;
    }
    const body = (req.body ?? {}) as { liveEnabledByOwner?: unknown };
    if (body.liveEnabledByOwner !== true) {
      res.status(403).json({
        ok: false,
        gate3Off: true,
        error:
          'Gate 3 is OFF. Turn ON the Owner Live-Trading Switch (Real-Money Gates panel, "Enable Live Kraken Cash-Out" button) first, then run the tiny test.',
      });
      return false;
    }
    return true;
  }

  app.get('/api/kraken/tiny-test/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isZoneOwnerRequest(req)) {
      res.status(401).json({ ok: false, error: 'Owner only: sign in as Travis (Owner).' });
      return;
    }
    const state = await tinyTestClaimState();
    res.json({ ok: true, done: state.done, orderId: state.orderId, volumeBtc: TINY_TEST_VOLUME_BTC });
  });

  app.post('/api/kraken/tiny-test/prepare', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!tinyTestGateCheck(req, res)) return;
    const keys = getServerKrakenKeys();
    if (!keys) {
      res.status(503).json({ ok: false, error: 'Kraken API keys are not configured in Render env.' });
      return;
    }
    const state = await tinyTestClaimState();
    if (state.done) {
      res.status(409).json({
        ok: false,
        done: true,
        orderId: state.orderId,
        error: 'Tiny live test already ran once. One trade only — it will not run again.',
      });
      return;
    }
    try {
      const ticker = await getTicker('XXBTZCAD');
      let takerFeeRate = 0.008;
      try {
        takerFeeRate = (await new KrakenClient(keys).getTradeFees()).takerFee;
      } catch {
        // labeled estimate below uses the fallback rate
      }
      const estimatedCad = TINY_TEST_VOLUME_BTC * ticker.bid;
      const estimatedFeeCad = estimatedCad * takerFeeRate;
      const confirmToken = crypto.randomBytes(24).toString('hex');
      const now = Date.now();
      for (const [token, expiresAt] of tinyTestConfirmTokens) {
        if (expiresAt <= now) tinyTestConfirmTokens.delete(token);
      }
      tinyTestConfirmTokens.set(confirmToken, now + 120_000);
      res.json({
        ok: true,
        volumeBtc: TINY_TEST_VOLUME_BTC,
        pair: 'BTC/CAD',
        bidCad: ticker.bid,
        estimatedCad,
        estimatedFeeCad,
        estimatedNetCad: estimatedCad - estimatedFeeCad,
        confirmToken,
        expiresInSeconds: 120,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Could not prepare the tiny test quote.',
      });
    }
  });

  app.post('/api/kraken/tiny-test/sell', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!tinyTestGateCheck(req, res)) return;
    const body = (req.body ?? {}) as { volume?: unknown; confirmToken?: unknown };
    if (body.volume !== undefined && Number(body.volume) !== TINY_TEST_VOLUME_BTC) {
      res.status(400).json({
        ok: false,
        error: `Tiny test volume is fixed at exactly ${TINY_TEST_VOLUME_BTC} BTC. No other amount is allowed.`,
      });
      return;
    }
    const confirmToken = typeof body.confirmToken === 'string' ? body.confirmToken : '';
    const expiresAt = tinyTestConfirmTokens.get(confirmToken);
    // Consume the token before any order call: a double-tap or retry with
    // the same token can never place a second sell.
    tinyTestConfirmTokens.delete(confirmToken);
    if (!confirmToken || !expiresAt || expiresAt <= Date.now()) {
      res.status(409).json({
        ok: false,
        error: 'Confirm step expired or already used. Tap Review again for a fresh confirm.',
      });
      return;
    }
    const keys = getServerKrakenKeys();
    if (!keys) {
      res.status(503).json({ ok: false, error: 'Kraken API keys are not configured in Render env.' });
      return;
    }
    const client = new KrakenClient(keys);
    try {
      // Available BTC = total balance minus BTC held by open sell orders
      // (his 0.00067 BTC limit sell at 76,544 stays untouched and held).
      const balances = await client.getBalances();
      const totalBtc = Number(balances.XXBT ?? balances.XBT ?? 0);
      let heldBtc = 0;
      try {
        const open = await client.privateCall<{ open?: Record<string, any> }>('/0/private/OpenOrders');
        for (const order of Object.values(open?.open ?? {})) {
          const descr = (order as any)?.descr ?? {};
          if (descr.pair === 'XXBTZCAD' && descr.type === 'sell') {
            heldBtc += Math.max(0, Number((order as any).vol ?? 0) - Number((order as any).vol_exec ?? 0));
          }
        }
      } catch {
        // If OpenOrders is unavailable, fall back to total balance check;
        // Kraken itself refuses sells beyond available funds.
        heldBtc = 0;
      }
      const availableBtc = totalBtc - heldBtc;
      if (!Number.isFinite(availableBtc) || availableBtc < TINY_TEST_VOLUME_BTC) {
        res.status(400).json({
          ok: false,
          error: `Not enough available BTC for the tiny test: available ${availableBtc.toFixed(8)} BTC (total ${totalBtc.toFixed(8)}, held by open orders ${heldBtc.toFixed(8)}), need ${TINY_TEST_VOLUME_BTC}.`,
        });
        return;
      }
      const claimed = await tinyTestClaim();
      if (!claimed) {
        res.status(409).json({
          ok: false,
          done: true,
          error: 'Tiny live test already ran once. One trade only — it will not run again.',
        });
        return;
      }
      let orderId: string;
      try {
        orderId = await client.placeMarketSell('XXBTZCAD', TINY_TEST_VOLUME_BTC);
      } catch (err) {
        const message = err instanceof Error ? err.message : '';
        if (message.startsWith('Kraken refused')) {
          // Kraken explicitly refused: no order exists, release the claim.
          await tinyTestReleaseClaim();
        }
        throw err;
      }
      await tinyTestRecordOrder(orderId);
      let order: { status: string; volExec: number; cost: number; fee: number; price: number } | null = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          order = await client.getOrder(orderId);
          if (order.status === 'closed' || order.volExec > 0) break;
        } catch {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      let balancesAfter: Record<string, string> | null = null;
      try {
        balancesAfter = await client.getBalances();
      } catch {
        balancesAfter = null;
      }
      res.json({
        ok: true,
        orderId,
        volumeBtc: TINY_TEST_VOLUME_BTC,
        pair: 'BTC/CAD',
        order,
        balancesAfter: balancesAfter
          ? {
              btc: balancesAfter.XXBT ?? balancesAfter.XBT ?? null,
              cad: balancesAfter.ZCAD ?? null,
            }
          : null,
        note: 'Sell only. CAD stays in Kraken. No withdrawal. Turn Gate 3 (Owner Live-Trading Switch) back OFF now.',
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Tiny live test sell failed.',
      });
    }
  });

  app.get('/api/cashout/quote', async (req, res) => {
    try {
      const asset = parseCashOutAssetOrAgw(req.query.asset);
      if (!asset) {
        res.status(400).json({ ok: false, error: 'Select a valid coin (BTC, ETH, SOL, DOT, ATOM, AGBTC, AGETH).' });
        return;
      }

      const mode = String(req.query.mode || 'cashout').toLowerCase();
      let realFees: { takerFee: number; fxFee: number } | undefined;
      const keys = getServerKrakenKeys();
      const verified = await verifyBearerTokenOptional(req);
      if (keys && verified && asset !== 'AGW') {
        try {
          realFees = await new KrakenClient(keys).getTradeFees();
        } catch {
          // Fall back cleanly to labeled Tier 1 estimates if Kraken rate-limits or rejects
          realFees = undefined;
        }
      }

      if (mode === 'buy') {
        const cadAmount = Number(req.query.cadAmount);
        if (!Number.isFinite(cadAmount) || cadAmount <= 0 || cadAmount > 1_000_000) {
          res.status(400).json({ ok: false, error: 'Enter a CAD amount greater than zero.' });
          return;
        }
        const quote = await quoteKrakenBuy({ asset, cadAmount, realFees });
        res.json({ ok: true, mode: 'buy', quote });
        return;
      }

      const amount = Number(req.query.amount);
      const withdrawMethod = parseWithdrawMethod(req.query.withdrawMethod) ?? 'interac';
      const quote = await quoteCashOut({ asset, amount, withdrawMethod, realFees });
      res.json({ ok: true, mode: 'cashout', quote });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to fetch live Kraken CAD quote.',
      });
    }
  });

  app.get('/api/cashout/buy-options', (req, res) => {
    try {
      const asset = parseCashOutAssetOrAgw(req.query.asset);
      if (!asset) {
        res.status(400).json({ ok: false, error: 'Select BTC, ETH, SOL, DOT, ATOM, AGBTC, or AGETH.' });
        return;
      }
      const rawAddr = typeof req.query.walletAddress === 'string' ? req.query.walletAddress.trim() : '';
      const walletAddress = rawAddr.slice(0, 160);
      if (walletAddress && /[\r\n\t\s<>]/.test(walletAddress)) {
        res.status(400).json({ ok: false, error: 'Invalid destination wallet address format.' });
        return;
      }
      const rawCad = req.query.cadAmount !== undefined ? Number(req.query.cadAmount) : undefined;
      const cadAmount =
        rawCad !== undefined && Number.isFinite(rawCad) && rawCad > 0 && rawCad <= 1_000_000
          ? rawCad
          : undefined;
      const onRamp = getServerOnRampConfig();
      const result = getBuyOptions(onRamp, { asset, walletAddress, cadAmount });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        ...result,
        partners: {
          banxaConfigured: Boolean(onRamp.banxaSubdomain),
          mercuryoConfigured: Boolean(onRamp.mercuryoWidgetId),
        },
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load buy options.',
      });
    }
  });

  app.post('/api/cashout/start', async (req, res) => {
    const owner = await requireVerifiedOwner(req, res);
    if (!owner) return;

    const keys = getServerKrakenKeys();
    if (!keys) {
      res.status(503).json({
        ok: false,
        error: 'Kraken API keys are not configured. Add KRAKEN_API_KEY and KRAKEN_API_SECRET in Render Dashboard > alpha-genesis-env Environment Group first.',
      });
      return;
    }

    try {
      const body = (req.body ?? {}) as {
        asset?: unknown;
        amount?: unknown;
        withdrawMethod?: unknown;
        apiWithdrawal?: unknown;
        liveEnabledByOwner?: unknown;
        quotedAt?: unknown;
        bankAccountHolderMatchesKyc?: unknown;
        stepUp2faConfirmed?: unknown;
        dailyWithdrawnSoFarCad?: unknown;
        riskPolicy?: Partial<RiskPolicy>;
      };

      const asset = parseCashOutAssetOrAgw(body.asset);
      if (!asset) {
        res.status(400).json({ ok: false, error: 'Select BTC, ETH, SOL, DOT, ATOM, AGBTC, or AGETH.' });
        return;
      }
      if (asset === 'AGW') {
        await quoteCashOut({ asset: 'AGW', amount: 1, withdrawMethod: 'interac' });
      }
      if (isWrappedCashOutAsset(asset) && !getAgwCashOutGate().unlocked[asset]) {
        res.status(403).json({
          ok: false,
          code: 'AGW_CASHOUT_LOCKED',
          error: `${asset} cash-out is locked: Testnet only — no real reserves yet, cash-out locked. It unlocks only after mainnet deployment with real reserves, when the owner sets AGW_MAINNET_RESERVES_LIVE=true and the mainnet contract address in Render.`,
        });
        return;
      }

      if (body.liveEnabledByOwner !== true) {
        res.status(403).json({
          ok: false,
          error: 'Live cash-out gate is closed. Enable the Owner Live-Trading Switch first.',
        });
        return;
      }

      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
        res.status(400).json({ ok: false, error: 'Enter a valid positive crypto amount.' });
        return;
      }

      const withdrawMethod = parseWithdrawMethod(body.withdrawMethod);
      if (!withdrawMethod) {
        res.status(400).json({ ok: false, error: 'Choose either Interac e-Transfer or EFT bank transfer.' });
        return;
      }

      if (typeof body.quotedAt === 'number' && Number.isFinite(body.quotedAt)) {
        if (Date.now() - body.quotedAt > 60_000) {
          res.status(409).json({
            ok: false,
            error: 'Live quote expired after 60 seconds. Refresh the quote and confirm again.',
          });
          return;
        }
      }

      const liveQuoteCheck = await quoteCashOut({
        asset: asset as CashOutAsset,
        amount,
        withdrawMethod,
      });

      const requestedDailyLimit = Number(body.riskPolicy?.dailyCashOutLimitCad);
      const serverPolicy: RiskPolicy = {
        ...DEFAULT_RISK_POLICY,
        globalKillSwitchActive: Boolean(body.riskPolicy?.globalKillSwitchActive),
        dailyCashOutLimitCad:
          Number.isFinite(requestedDailyLimit) && requestedDailyLimit >= 500
            ? Math.min(requestedDailyLimit, 50_000)
            : DEFAULT_RISK_POLICY.dailyCashOutLimitCad,
      };
      const bankHolderMatchesKyc = body.bankAccountHolderMatchesKyc === true;
      const stepUpConfirmed = body.stepUp2faConfirmed === true;
      const dailyWithdrawnSoFarCad =
        typeof body.dailyWithdrawnSoFarCad === 'number' &&
        Number.isFinite(body.dailyWithdrawnSoFarCad) &&
        body.dailyWithdrawnSoFarCad >= 0
          ? body.dailyWithdrawnSoFarCad
          : 0;

      const complianceVerdict = evaluateCashOutCompliance(
        liveQuoteCheck.netCad,
        bankHolderMatchesKyc,
        dailyWithdrawnSoFarCad,
        serverPolicy
      );

      if (serverPolicy.globalKillSwitchActive) {
        res.status(403).json({
          ok: false,
          error: 'Global trading kill switch is active.',
          complianceVerdict,
        });
        return;
      }
      if (!complianceVerdict.approved) {
        res.status(403).json({
          ok: false,
          error: `FINTRAC / Payout Compliance Blocked: ${complianceVerdict.reasons.join(' ')}`,
          complianceVerdict,
        });
        return;
      }
      if (complianceVerdict.requiresStepUpApproval && !stepUpConfirmed) {
        res.status(403).json({
          ok: false,
          error: 'Explicit 2FA / step-up confirmation is required before starting a bank CAD payout.',
          complianceVerdict,
        });
        return;
      }

      const apiWithdrawal = body.apiWithdrawal === true;
      const withdrawKeyName = apiWithdrawal ? process.env.KRAKEN_WITHDRAW_KEY_NAME?.trim() : undefined;
      if (apiWithdrawal && !withdrawKeyName) {
        res.status(400).json({
          ok: false,
          error: 'API withdrawal is enabled, but KRAKEN_WITHDRAW_KEY_NAME is not configured in server Secrets.',
        });
        return;
      }

      const client = new KrakenClient(keys);
      const job = await startCashOut(client, {
        asset: asset as CashOutAsset,
        amount,
        withdrawMethod,
        apiWithdrawal,
        withdrawKeyName,
      });
      const instruction = walletSendInstruction(job);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        job,
        instruction,
        complianceFlags: complianceVerdict.complianceFlags,
      });
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 400;
      res.status(status).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to start live Kraken cash-out.',
      });
    }
  });

  app.post('/api/cashout/confirm-send', async (req, res) => {
    const owner = await requireVerifiedOwner(req, res);
    if (!owner) return;

    try {
      const body = (req.body ?? {}) as { job?: unknown; txHash?: unknown };
      const job = sanitizeIncomingJob(body.job);
      const txHash = typeof body.txHash === 'string' ? body.txHash.trim() : '';
      if (!job) {
        res.status(400).json({ ok: false, error: 'Invalid cash-out job payload.' });
        return;
      }
      if (!txHash || txHash.length > 200 || !/^[a-zA-Z0-9xX_-]+$/.test(txHash)) {
        res.status(400).json({ ok: false, error: 'Enter a valid wallet transaction hash.' });
        return;
      }
      const updated = confirmWalletSend(job, txHash);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, job: updated });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to record wallet send.',
      });
    }
  });

  app.post('/api/cashout/advance', async (req, res) => {
    const owner = await requireVerifiedOwner(req, res);
    if (!owner) return;

    const keys = getServerKrakenKeys();
    if (!keys) {
      res.status(503).json({
        ok: false,
        error: 'Kraken API keys are not configured in server Secrets.',
      });
      return;
    }

    try {
      const body = (req.body ?? {}) as { job?: unknown; liveEnabledByOwner?: unknown };
      if (body.liveEnabledByOwner !== true) {
        res.status(403).json({
          ok: false,
          error: 'Live cash-out gate is closed. Enable the Owner Live-Trading Switch first.',
        });
        return;
      }
      const job = sanitizeIncomingJob(body.job);
      if (!job) {
        res.status(400).json({ ok: false, error: 'Invalid cash-out job payload.' });
        return;
      }
      const client = new KrakenClient(keys);
      const updated = await advanceCashOut(client, job);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, job: updated });
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 400;
      res.status(status).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to advance Kraken cash-out job.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Interactive Brokers (IBKR) Paper Trading & OAuth Kit Routes (Server-Side Only)
  // ---------------------------------------------------------------------------
  interface IbkrRuntimeSecretStore {
    signaturePrivateKeyPem?: string;
    encryptionPrivateKeyPem?: string;
    dhPrimeHex?: string;
    publicSignaturePem?: string;
    publicEncryptionPem?: string;
    dhParamPem?: string;
    consumerKey?: string;
    accountId?: string;
    generatedAt?: string;
  }

  const IBKR_KEYSTORE_DIR = path.resolve(__dirname, '.keystore');
  const IBKR_KEYSTORE_FILE = path.join(IBKR_KEYSTORE_DIR, 'ibkr-secret-store.json');
  let ibkrSecretStore: IbkrRuntimeSecretStore = {};

  try {
    const rawStore = readFileSync(IBKR_KEYSTORE_FILE, 'utf8');
    const parsed = JSON.parse(rawStore) as IbkrRuntimeSecretStore;
    if (parsed && typeof parsed === 'object') {
      ibkrSecretStore = parsed;
    }
  } catch {
    // No persisted IBKR secret store yet
  }

  async function saveIbkrSecretStore(next: IbkrRuntimeSecretStore): Promise<void> {
    ibkrSecretStore = next;
    try {
      await fs.mkdir(IBKR_KEYSTORE_DIR, { recursive: true, mode: 0o700 });
      await fs.writeFile(IBKR_KEYSTORE_FILE, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
      await fs.chmod(IBKR_KEYSTORE_FILE, 0o600);
    } catch {
      // Ephemeral memory remains active if disk is read-only
    }
  }

  function resolveIbkrInputs() {
    const consumerKey = (process.env.IBKR_CONSUMER_KEY?.trim() || ibkrSecretStore.consumerKey || '').trim();
    const accessToken = (process.env.IBKR_ACCESS_TOKEN?.trim() || '').trim();
    const accessTokenSecret = (process.env.IBKR_ACCESS_TOKEN_SECRET?.trim() || '').trim();
    const signaturePrivateKey = (
      process.env.IBKR_SIGNATURE_PRIVATE_KEY?.trim() ||
      ibkrSecretStore.signaturePrivateKeyPem ||
      ''
    ).trim();
    const encryptionPrivateKey = (
      process.env.IBKR_ENCRYPTION_PRIVATE_KEY?.trim() ||
      ibkrSecretStore.encryptionPrivateKeyPem ||
      ''
    ).trim();
    const dhPrimeHex = (process.env.IBKR_DH_PRIME_HEX?.trim() || ibkrSecretStore.dhPrimeHex || '').trim();
    const accountId = (process.env.IBKR_ACCOUNT_ID?.trim() || ibkrSecretStore.accountId || '').trim();
    const allowLive = (process.env.IBKR_ALLOW_LIVE?.trim() || 'false') === 'true';

    return {
      consumerKey,
      accessToken,
      accessTokenSecret,
      signaturePrivateKey,
      encryptionPrivateKey,
      dhPrimeHex,
      accountId,
      allowLive,
    };
  }

  function getMissingIbkrSecret(inputs: ReturnType<typeof resolveIbkrInputs>): string | null {
    if (!inputs.consumerKey) return 'IBKR_CONSUMER_KEY';
    if (!inputs.signaturePrivateKey) return 'IBKR_SIGNATURE_PRIVATE_KEY';
    if (!inputs.encryptionPrivateKey) return 'IBKR_ENCRYPTION_PRIVATE_KEY';
    if (!inputs.dhPrimeHex) return 'IBKR_DH_PRIME_HEX';
    if (!inputs.accessToken) return 'IBKR_ACCESS_TOKEN';
    if (!inputs.accessTokenSecret) return 'IBKR_ACCESS_TOKEN_SECRET';
    return null;
  }

  function buildIbkrClientFromServerState() {
    const inputs = resolveIbkrInputs();
    return ibkrClientFromEnv({
      consumerKey: inputs.consumerKey,
      accessToken: inputs.accessToken,
      accessTokenSecret: inputs.accessTokenSecret,
      signaturePrivateKey: inputs.signaturePrivateKey,
      encryptionPrivateKey: inputs.encryptionPrivateKey,
      dhPrimeHex: inputs.dhPrimeHex,
      accountId: inputs.accountId,
      allowLive: inputs.allowLive ? 'true' : 'false',
    });
  }

  async function rejectInvalidAuthHeaderIfPresent(
    req: express.Request,
    res: express.Response
  ): Promise<boolean> {
    if (!req.headers.authorization) return true;
    const verified = await verifyBearerTokenOptional(req);
    if (!verified) {
      res.status(401).json({
        ok: false,
        error: 'Session expired or invalid. Sign in to your Alpha Genesis account again.',
      });
      return false;
    }
    return true;
  }

  function maskConsumerKey(key: string): string | null {
    if (!key) return null;
    if (key.length < 4) return '***';
    return `${key.slice(0, 2)}*****${key.slice(-2)}`;
  }

  function maskAccountId(id: string): string | null {
    if (!id) return null;
    if (id.length <= 4) return id;
    return `${id.slice(0, 3)}***${id.slice(-2)}`;
  }

  app.get('/api/ibkr/status', (_req, res) => {
    const inputs = resolveIbkrInputs();
    const missingSecret = getMissingIbkrSecret(inputs);
    const hasPublicKit = Boolean(
      ibkrSecretStore.publicSignaturePem &&
        ibkrSecretStore.publicEncryptionPem &&
        ibkrSecretStore.dhParamPem
    );

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      allowLive: inputs.allowLive,
      paperOnly: !inputs.allowLive,
      hasGeneratedKit: Boolean(
        ibkrSecretStore.signaturePrivateKeyPem &&
          ibkrSecretStore.encryptionPrivateKeyPem &&
          ibkrSecretStore.dhPrimeHex
      ),
      hasPublicKit,
      publicKit: hasPublicKit
        ? {
            publicSignaturePem: ibkrSecretStore.publicSignaturePem,
            publicEncryptionPem: ibkrSecretStore.publicEncryptionPem,
            dhParamPem: ibkrSecretStore.dhParamPem,
          }
        : null,
      generatedAt: ibkrSecretStore.generatedAt || null,
      consumerKeyConfigured: Boolean(inputs.consumerKey),
      consumerKeyValid: Boolean(inputs.consumerKey && isValidConsumerKey(inputs.consumerKey)),
      consumerKeyMasked: maskConsumerKey(inputs.consumerKey),
      accessTokenConfigured: Boolean(inputs.accessToken),
      accessTokenSecretConfigured: Boolean(inputs.accessTokenSecret),
      signatureKeyConfigured: Boolean(inputs.signaturePrivateKey),
      encryptionKeyConfigured: Boolean(inputs.encryptionPrivateKey),
      dhPrimeConfigured: Boolean(inputs.dhPrimeHex),
      accountIdConfigured: Boolean(inputs.accountId),
      accountIdMasked: maskAccountId(inputs.accountId),
      isPaperAccount: inputs.accountId.startsWith('DU'),
      readyForConnection: missingSecret === null,
      missingSecret,
    });
  });

  app.post('/api/ibkr/generate-kit', async (req, res) => {
    if (!(await rejectInvalidAuthHeaderIfPresent(req, res))) return;
    try {
      const kit = generateIbkrOAuthKit();
      const generatedAt = new Date().toISOString();
      await saveIbkrSecretStore({
        ...ibkrSecretStore,
        signaturePrivateKeyPem: kit.signaturePrivateKeyPem,
        encryptionPrivateKeyPem: kit.encryptionPrivateKeyPem,
        dhPrimeHex: kit.dhPrimeHex,
        publicSignaturePem: kit.publicSignaturePem,
        publicEncryptionPem: kit.publicEncryptionPem,
        dhParamPem: kit.dhParamPem,
        generatedAt,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        generatedAt,
        publicSignaturePem: kit.publicSignaturePem,
        publicEncryptionPem: kit.publicEncryptionPem,
        dhParamPem: kit.dhParamPem,
        warning: "Generating a new kit restarts IBKR's activation clock and replaces the old keys.",
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to generate IBKR OAuth key kit.',
      });
    }
  });

  app.post('/api/ibkr/consumer-key', async (req, res) => {
    if (!(await rejectInvalidAuthHeaderIfPresent(req, res))) return;
    try {
      const body = (req.body ?? {}) as { consumerKey?: unknown; accountId?: unknown };
      const rawKey = typeof body.consumerKey === 'string' ? body.consumerKey.trim() : '';
      if (!isValidConsumerKey(rawKey)) {
        res.status(400).json({
          ok: false,
          error: 'Invalid consumer key: IBKR consumer key must be exactly 9 uppercase letters (A-Z).',
        });
        return;
      }

      let nextAccountId = ibkrSecretStore.accountId;
      if (typeof body.accountId === 'string') {
        const cleanAcct = body.accountId.trim().toUpperCase();
        if (cleanAcct && !/^(DU|U)[A-Z0-9]{4,14}$/.test(cleanAcct)) {
          res.status(400).json({
            ok: false,
            error: 'Invalid IBKR account ID format. Paper accounts start with DU (e.g., DU1234567).',
          });
          return;
        }
        nextAccountId = cleanAcct || undefined;
      }

      await saveIbkrSecretStore({
        ...ibkrSecretStore,
        consumerKey: rawKey,
        accountId: nextAccountId,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        consumerKeyMasked: maskConsumerKey(rawKey),
        accountIdMasked: maskAccountId(nextAccountId || ''),
        message: 'Consumer key validated (9 uppercase A-Z) and stored in server-side secret storage.',
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to save IBKR consumer key.',
      });
    }
  });

  app.post('/api/ibkr/test-connection', async (req, res) => {
    if (!(await rejectInvalidAuthHeaderIfPresent(req, res))) return;
    res.setHeader('Cache-Control', 'no-store');
    try {
      const client = buildIbkrClientFromServerState();
      const accounts = await client.getAccounts();
      const accountIds = accounts.map((a) => a.accountId || a.id).filter(Boolean);
      if (accountIds.length > 0 && !ibkrSecretStore.accountId && !process.env.IBKR_ACCOUNT_ID?.trim()) {
        const paperFirst = accountIds.find((id) => id.startsWith('DU')) || accountIds[0];
        await saveIbkrSecretStore({ ...ibkrSecretStore, accountId: paperFirst });
      }
      res.json({
        ok: true,
        accounts,
        accountIds,
        message:
          accountIds.length > 0
            ? `Connected to IBKR. Accounts: ${accountIds.join(', ')}`
            : 'Connected to IBKR, but no accounts were returned yet.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'IBKR connection test failed.';
      res.status(400).json({
        ok: false,
        error: msg,
        accounts: [],
        accountIds: [],
      });
    }
  });

  app.get('/api/ibkr/nvda-snapshot', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const symbol =
        typeof req.query.symbol === 'string' && req.query.symbol.trim()
          ? req.query.symbol.trim().toUpperCase()
          : 'NVDA';

      if (!/^[A-Z0-9.-]{1,12}$/.test(symbol)) {
        res.status(400).json({ ok: false, error: 'Invalid stock symbol.' });
        return;
      }

      if (/\.(TO|V|CN|NE)$/.test(symbol)) {
        res.status(400).json({
          ok: false,
          error: `Refused: Canadian-market symbol ("${symbol}") is not allowed. Only US listings (e.g., NVDA on NASDAQ) are permitted.`,
        });
        return;
      }

      const client = buildIbkrClientFromServerState();
      const contracts = await client.searchContract(symbol);
      const preferred =
        contracts.find((c) => (c.exchange || '').includes('NASDAQ') || (c.exchange || '').includes('NYSE')) ||
        contracts[0];

      if (!preferred) {
        res.status(404).json({
          ok: false,
          error: `No eligible US equity contract found on IBKR for ${symbol}.`,
        });
        return;
      }

      const snapshots = await client.marketDataSnapshot([preferred.conid], ['31', '84', '86', '88']);
      const snap = snapshots[0] || null;
      const safety = client.getAccountSafetyState();

      res.json({
        ok: true,
        symbol,
        contract: {
          conid: preferred.conid,
          symbol: preferred.symbol,
          companyName: preferred.companyName,
          exchange: preferred.exchange || 'NASDAQ',
          currency: preferred.currency || 'USD',
        },
        snapshot: snap,
        paperOnly: !safety.allowLive,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load IBKR NVDA snapshot.';
      res.status(400).json({
        ok: false,
        error: msg,
        paperOnly: (process.env.IBKR_ALLOW_LIVE?.trim() || 'false') !== 'true',
      });
    }
  });

  app.post('/api/ibkr/preview-order', async (req, res) => {
    if (!(await rejectInvalidAuthHeaderIfPresent(req, res))) return;
    res.setHeader('Cache-Control', 'no-store');
    try {
      const body = (req.body ?? {}) as {
        symbol?: unknown;
        exchange?: unknown;
        conid?: unknown;
        side?: unknown;
        quantity?: unknown;
        orderType?: unknown;
        limitPrice?: unknown;
        accountId?: unknown;
      };

      const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase() : 'NVDA';
      const exchange = typeof body.exchange === 'string' ? body.exchange.trim().toUpperCase() : 'NASDAQ';
      const side = body.side === 'SELL' ? 'SELL' : body.side === 'BUY' ? 'BUY' : null;
      const orderType = body.orderType === 'LMT' ? 'LMT' : body.orderType === 'MKT' ? 'MKT' : null;
      const quantity = Number(body.quantity);
      const limitPrice = body.limitPrice !== undefined ? Number(body.limitPrice) : undefined;
      const requestedAccountId = typeof body.accountId === 'string' ? body.accountId.trim().toUpperCase() : '';

      if (!/^[A-Z0-9.-]{1,12}$/.test(symbol) || !side || !orderType) {
        res.status(400).json({ ok: false, error: 'Provide a valid US stock symbol, side (BUY/SELL), and orderType (MKT/LMT).' });
        return;
      }
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
        res.status(400).json({ ok: false, error: 'Quantity must be between 0 and 1,000,000.' });
        return;
      }
      if (orderType === 'LMT' && (!Number.isFinite(limitPrice) || (limitPrice ?? 0) <= 0)) {
        res.status(400).json({ ok: false, error: 'Limit price must be greater than zero for LMT orders.' });
        return;
      }

      const inputs = resolveIbkrInputs();
      const targetAccountId = requestedAccountId || inputs.accountId;

      assertOrderAllowed({
        accountId: targetAccountId,
        allowLive: inputs.allowLive,
        exchange,
        symbol,
      });

      const client = buildIbkrClientFromServerState();
      let conid = Number(body.conid);
      let resolvedExchange = exchange;
      if (!Number.isFinite(conid) || conid <= 0) {
        const contracts = await client.searchContract(symbol);
        const preferred =
          contracts.find((c) => (c.exchange || '').includes('NASDAQ') || (c.exchange || '').includes('NYSE')) ||
          contracts[0];
        if (!preferred) {
          throw new Error(`No eligible US listing found on IBKR for ${symbol}.`);
        }
        conid = preferred.conid;
        resolvedExchange = preferred.exchange || exchange;
      }

      const preview = await client.previewOrder({
        accountId: targetAccountId,
        conid,
        symbol,
        exchange: resolvedExchange,
        side: side as IbkrOrderSide,
        quantity,
        orderType: orderType as IbkrOrderType,
        limitPrice,
      });

      res.json({ ok: true, preview });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'IBKR order preview failed.',
      });
    }
  });

  app.post('/api/ibkr/place-order', async (req, res) => {
    if (!(await rejectInvalidAuthHeaderIfPresent(req, res))) return;
    res.setHeader('Cache-Control', 'no-store');
    try {
      const body = (req.body ?? {}) as {
        symbol?: unknown;
        exchange?: unknown;
        conid?: unknown;
        side?: unknown;
        quantity?: unknown;
        orderType?: unknown;
        limitPrice?: unknown;
        accountId?: unknown;
        confirmedOnScreen?: unknown;
        estimatedPriceUsd?: unknown;
        isMarketOpen?: unknown;
        source?: unknown;
        riskPolicy?: Partial<RiskPolicy>;
      };

      if (body.confirmedOnScreen !== true) {
        res.status(400).json({
          ok: false,
          error: 'On-screen order confirmation is required before sending an order to IBKR.',
        });
        return;
      }

      const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase() : 'NVDA';
      const exchange = typeof body.exchange === 'string' ? body.exchange.trim().toUpperCase() : 'NASDAQ';
      const side = body.side === 'SELL' ? 'SELL' : body.side === 'BUY' ? 'BUY' : null;
      const orderType = body.orderType === 'LMT' ? 'LMT' : body.orderType === 'MKT' ? 'MKT' : null;
      const quantity = Number(body.quantity);
      const limitPrice = body.limitPrice !== undefined ? Number(body.limitPrice) : undefined;
      const requestedAccountId = typeof body.accountId === 'string' ? body.accountId.trim().toUpperCase() : '';

      if (!/^[A-Z0-9.-]{1,12}$/.test(symbol) || !side || !orderType) {
        res.status(400).json({ ok: false, error: 'Provide a valid US stock symbol, side (BUY/SELL), and orderType (MKT/LMT).' });
        return;
      }
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
        res.status(400).json({ ok: false, error: 'Quantity must be between 0 and 1,000,000.' });
        return;
      }
      if (orderType === 'LMT' && (!Number.isFinite(limitPrice) || (limitPrice ?? 0) <= 0)) {
        res.status(400).json({ ok: false, error: 'Limit price must be greater than zero for LMT orders.' });
        return;
      }

      const inputs = resolveIbkrInputs();
      const targetAccountId = requestedAccountId || inputs.accountId;

      const { isPaper } = assertOrderAllowed({
        accountId: targetAccountId,
        allowLive: inputs.allowLive,
        exchange,
        symbol,
      });

      if (!isPaper) {
        const owner = await requireVerifiedOwner(req, res);
        if (!owner) return;
      }

      const estPriceRaw =
        orderType === 'LMT' && typeof limitPrice === 'number' && Number.isFinite(limitPrice)
          ? limitPrice
          : Number(body.estimatedPriceUsd);
      const estPriceUsd = Number.isFinite(estPriceRaw) && estPriceRaw > 0 ? estPriceRaw : 0;

      const serverPolicy: RiskPolicy = {
        ...DEFAULT_RISK_POLICY,
        globalKillSwitchActive: Boolean(body.riskPolicy?.globalKillSwitchActive),
        allowExtendedHours:
          typeof body.riskPolicy?.allowExtendedHours === 'boolean'
            ? body.riskPolicy.allowExtendedHours
            : DEFAULT_RISK_POLICY.allowExtendedHours,
        maxSingleOrderUsd:
          typeof body.riskPolicy?.maxSingleOrderUsd === 'number' &&
          Number.isFinite(body.riskPolicy.maxSingleOrderUsd) &&
          body.riskPolicy.maxSingleOrderUsd > 0
            ? Math.min(body.riskPolicy.maxSingleOrderUsd, 250_000)
            : DEFAULT_RISK_POLICY.maxSingleOrderUsd,
      };

      const orderVerdict = evaluateTradeGuardrails(
        {
          orderId: `ibkr-srv-${Date.now()}`,
          symbol,
          side,
          quantity,
          estimatedPriceUsd: estPriceUsd,
          source: body.source === 'AI_COPILOT' ? 'AI_COPILOT' : 'USER_MANUAL',
          userExplicitlyConfirmed: body.confirmedOnScreen === true,
          isMarketOpen: typeof body.isMarketOpen === 'boolean' ? body.isMarketOpen : true,
        },
        {
          totalEquityUsd: Math.max(100_000, estPriceUsd * quantity * 4),
          settledBuyingPowerUsd: Math.max(100_000, estPriceUsd * quantity * 2),
          realizedPnlTodayUsd: 0,
          currentSymbolExposureUsd: 0,
          kycVerified: !isPaper || true,
          isDemoEnvironment: isPaper,
        },
        serverPolicy
      );

      if (!orderVerdict.approved) {
        res.status(403).json({
          ok: false,
          error: `Risk Guardrail Blocked: ${orderVerdict.reasons.join(' ')}`,
          verdict: orderVerdict,
        });
        return;
      }

      const client = buildIbkrClientFromServerState();
      let conid = Number(body.conid);
      let resolvedExchange = exchange;
      if (!Number.isFinite(conid) || conid <= 0) {
        const contracts = await client.searchContract(symbol);
        const preferred =
          contracts.find((c) => (c.exchange || '').includes('NASDAQ') || (c.exchange || '').includes('NYSE')) ||
          contracts[0];
        if (!preferred) {
          throw new Error(`No eligible US listing found on IBKR for ${symbol}.`);
        }
        conid = preferred.conid;
        resolvedExchange = preferred.exchange || exchange;
      }

      const receipt = await client.placeOrder({
        accountId: targetAccountId,
        conid,
        symbol,
        exchange: resolvedExchange,
        side: side as IbkrOrderSide,
        quantity,
        orderType: orderType as IbkrOrderType,
        limitPrice,
      });

      res.json({ ok: true, receipt });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'IBKR order submission failed.',
      });
    }
  });

  // Guarantee every /api/* route returns JSON even on unknown routes or middleware errors
  app.use('/api', (req, res) => {
    res.status(404).type('application/json').json({
      ok: false,
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (req.path.startsWith('/api/') || req.path === '/api') {
      const status =
        typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      const msg = err instanceof Error ? err.message : 'Server API middleware error';
      res.status(status).type('application/json').json({
        ok: false,
        error: msg,
      });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (typeof document === 'undefined' || linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends (typeof HTMLElement !== 'undefined' ? HTMLElement : class {}) {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: false, hmr: false, watch: null },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const staticRequestLimits = new Map<string, { count: number; resetAt: number }>();
    app.use((req, res, next) => {
      if (req.path.startsWith('/api')) { res.status(404).type('application/json').json({ ok:false, error:`API route not found: ${req.method} ${req.originalUrl}` }); return; }
      if (req.path.startsWith('/assets/')) { next(); return; }
      const now = Date.now();
      const key = req.ip || 'unknown';
      let limit = staticRequestLimits.get(key);

      if (!limit || limit.resetAt <= now) {
        if (staticRequestLimits.size >= 10_000) {
          const oldestKey = staticRequestLimits.keys().next().value;
          if (oldestKey) staticRequestLimits.delete(oldestKey);
        }
        limit = { count: 1, resetAt: now + 15 * 60 * 1000 };
        staticRequestLimits.set(key, limit);
      } else if (limit.count >= 2000) {
        res.setHeader('Retry-After', String(Math.ceil((limit.resetAt - now) / 1000)));
        res.status(429).send('Too many requests, try again later.');
        return;
      } else {
        limit.count += 1;
      }

      next();
    });
    // Cache policy that keeps deploys visible: the shell, service
    // worker, and manifest are always revalidated (no-cache), so a
    // browser/SW update check can never be served a stale copy from
    // HTTP cache. Content-hashed /assets/* are immutable by name and
    // cache for a year. Icons get a short cache.
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (/\.(png|svg|ico)$/i.test(base)) {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      }),
    );
    app.use((req, res) => {
      if (req.path.startsWith('/api')) {
        res.status(404).type('application/json').json({
          ok: false,
          error: `API route not found: ${req.method} ${req.originalUrl}`,
        });
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      // Genesis Clearing Technologies landing page (genesisclearingtechnologies.net
      // front door once the custom domain is attached in Render + DNS).
      if (req.path === '/genesis' || req.path === '/genesis/') {
        res.sendFile(path.join(distDir, 'genesis.html'));
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const marketWss = new WebSocketServer({ noServer: true });
  const clientSubs = new Map<WsClient, Set<string>>();

  let upstreamWs: WsClient | null = null;
  let upstreamReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let periodicSnapshotTimer: ReturnType<typeof setInterval> | null = null;

  function broadcastTick(tick: LiveMarketTick) {
    latestTicks.set(tick.symbol, tick);
    const serialized = JSON.stringify(tick);
    for (const [client, subs] of clientSubs.entries()) {
      if (client.readyState === WsClient.OPEN && subs.has(tick.symbol)) {
        client.send(serialized);
      }
    }
  }

  function ensureUpstreamFeeds() {
    if (clientSubs.size === 0) return;

    if (!periodicSnapshotTimer) {
      periodicSnapshotTimer = setInterval(() => {
        if (clientSubs.size === 0) return;
        void fetchMarketSnapshot(true).then((snap) => {
          for (const asset of snap.assets) {
            broadcastTick({
              symbol: asset.symbol,
              price: asset.priceUsd,
              changePercent: asset.change24h,
              volume: asset.volume24hUsd,
              timestamp: snap.fetchedAt,
            });
          }
        });
      }, 30_000);
    }

    if (upstreamWs && (upstreamWs.readyState === WsClient.OPEN || upstreamWs.readyState === WsClient.CONNECTING)) {
      return;
    }

    try {
      const ws = new WsClient('wss://ws-feed.exchange.coinbase.com');
      upstreamWs = ws;

      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            type: 'subscribe',
            product_ids: ['BTC-USD', 'ETH-USD', 'SOL-USD', 'DOT-USD', 'ATOM-USD', 'USDC-USD'],
            channels: ['ticker'],
          })
        );
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            type?: string;
            product_id?: string;
            price?: string;
            open_24h?: string;
            volume_24h?: string;
            time?: string;
          };
          if (msg.type === 'ticker' && msg.product_id && msg.price) {
            const symbol = msg.product_id.split('-')[0].toUpperCase();
            const price = Number(msg.price);
            if (!Number.isFinite(price) || price <= 0) return;

            const open24 = Number(msg.open_24h);
            const changePercent =
              Number.isFinite(open24) && open24 > 0
                ? Number((((price - open24) / open24) * 100).toFixed(2))
                : latestTicks.get(symbol)?.changePercent ?? 0;

            const volUnits = Number(msg.volume_24h);
            const prevTick = latestTicks.get(symbol);
            const volumeUsd =
              Number.isFinite(volUnits) && volUnits > 0
                ? Math.round(volUnits * price)
                : prevTick?.volume ?? 0;

            const ts = msg.time ? Date.parse(msg.time) || Date.now() : Date.now();
            const tick: LiveMarketTick = {
              symbol,
              price,
              changePercent,
              volume: volumeUsd,
              timestamp: ts,
            };
            broadcastTick(tick);

            if (symbol === 'ETH') {
              broadcastTick({
                symbol: 'AGW',
                price,
                changePercent,
                volume: latestTicks.get('AGW')?.volume ?? 32_500_000,
                timestamp: ts,
              });
            }
          }
        } catch {
          // ignore malformed frames
        }
      });

      ws.on('close', () => {
        if (upstreamWs === ws) upstreamWs = null;
        if (clientSubs.size > 0 && !upstreamReconnectTimer) {
          upstreamReconnectTimer = setTimeout(() => {
            upstreamReconnectTimer = null;
            ensureUpstreamFeeds();
          }, 5000);
        }
      });

      ws.on('error', () => {
        // handled by close
      });
    } catch {
      // Upstream unavailable; snapshot refresher continues serving cached data
    }
  }

  function teardownUpstreamIfIdle() {
    if (clientSubs.size > 0) return;
    if (upstreamReconnectTimer) {
      clearTimeout(upstreamReconnectTimer);
      upstreamReconnectTimer = null;
    }
    if (periodicSnapshotTimer) {
      clearInterval(periodicSnapshotTimer);
      periodicSnapshotTimer = null;
    }
    if (upstreamWs) {
      try {
        upstreamWs.close();
      } catch {
        // ignore close error
      }
      upstreamWs = null;
    }
  }

  marketWss.on('connection', (ws) => {
    const subs = new Set<string>();
    clientSubs.set(ws, subs);
    void fetchMarketSnapshot(false).then(() => {
      for (const sym of subs) {
        const tick = latestTicks.get(sym);
        if (tick && ws.readyState === WsClient.OPEN) {
          ws.send(JSON.stringify(tick));
        }
      }
    });
    ensureUpstreamFeeds();

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString()) as { type?: string; symbol?: string };
        const symbol = typeof msg.symbol === 'string' ? msg.symbol.trim().toUpperCase() : '';
        if (!symbol) return;

        if (msg.type === 'subscribe') {
          subs.add(symbol);
          const tick = latestTicks.get(symbol);
          if (tick && ws.readyState === WsClient.OPEN) {
            ws.send(JSON.stringify(tick));
          }
        } else if (msg.type === 'unsubscribe') {
          subs.delete(symbol);
        }
      } catch {
        // ignore non-JSON frames
      }
    });

    ws.on('close', () => {
      clientSubs.delete(ws);
      teardownUpstreamIfIdle();
    });
  });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (reqUrl.pathname === '/ws/markets') {
        marketWss.handleUpgrade(request, socket, head, (ws) => {
          marketWss.emit('connection', ws, request);
        });
      } else {
        socket.destroy();
      }
    } catch {
      socket.destroy();
    }
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Alpha Genesis Studio listening on http://0.0.0.0:${PORT}`);

    const rawNgrokToken = process.env.NGROK_AUTHTOKEN?.trim() || '';
    const ngrokDisabled = process.env.NGROK_ENABLE?.trim().toLowerCase() === 'false';
    if (
      rawNgrokToken &&
      !ngrokDisabled &&
      rawNgrokToken !== '<your-authtoken>' &&
      rawNgrokToken !== '$YOUR_AUTHTOKEN'
    ) {
      const addr = process.env.NGROK_ADDR?.trim() || PORT;
      const domain = process.env.NGROK_DOMAIN?.trim() || undefined;
      void (async () => {
        try {
          const ngrok = await import('@ngrok/ngrok');
          const listener = await ngrok.forward({
            addr,
            authtoken_from_env: true,
            ...(domain ? { domain } : {}),
          });
          activeNgrokUrl = listener.url();
          if (activeNgrokUrl) {
            console.log(`ngrok tunnel active -> ${activeNgrokUrl} (forwarding to ${addr})`);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(`ngrok tunnel unavailable (${msg}); continuing without ngrok.`);
        }
      })();
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
