// adapters/multiChainRpcClient.ts — FIXED version (2026-12-01)
//
// Fixes vs the 2026-11-30 paste:
// 1. Polkadot ss58 is 42, matching the Alpha Genesis HD wallet, so the app
//    never shows two different DOT addresses for the same key.
// 2. ILP no longer defaults to localhost. On a phone localhost is the phone
//    itself, so the old default could only fail. The endpoint now comes from
//    ILP_CONNECTOR_URL (the Render server's URL once it exists); until then
//    requireIlpEndpoint() fails with a plain message instead of a mystery
//    network error.
// 3. queryChainTip never throws raw. Every failure (RPC down, HTTP error,
//    JSON-RPC error, rate limit) returns a plain "unavailable" line the UI
//    can show as-is. Solana's public endpoint rate-limits often, so this
//    matters there first.
// 4. Cosmos tip added (REST latest-block), so all five chains the app
//    tracks can report a tip. Polkadot still needs a WebSocket client,
//    which this file deliberately does not fake over HTTP.
// 5. Env reads are guarded, so the file also loads in a browser bundle
//    where `process` may not exist.

import { alphaGenesisNetworkConfig } from '../engine/walletIdentity.ts';
import { fetchJson } from '../services/fetchJson.ts';

export { alphaGenesisNetworkConfig };

function env(name: string): string | undefined {
  if (typeof process !== 'undefined' && process.env) {
    return process.env[name];
  }
  return undefined;
}

export const MULTI_CHAIN_RPC_CONFIG = {
  bitcoin: { network: 'mainnet', rpc: env('BTC_RPC_URL') || 'https://mempool.space/api' },
  ethereum: { chainId: 1, rpc: env('ETH_RPC_URL') || 'https://ethereum-rpc.publicnode.com' },
  polkadot: {
    ss58: 42,
    ws: env('DOT_WS_URL') || 'wss://rpc.polkadot.io',
    http: env('DOT_RPC_URL') || 'https://polkadot-rpc.publicnode.com',
  },
  solana: { cluster: 'mainnet-beta', rpc: env('SOL_RPC_URL') || 'https://solana-rpc.publicnode.com' },
  cosmos: { chainId: 'cosmoshub-4', rest: env('COSMOS_REST_URL') || 'https://cosmos-rest.publicnode.com' },
  ilp: { connectorEndpoint: env('ILP_CONNECTOR_URL') || null },
  alphaGenesis: alphaGenesisNetworkConfig,
} as const;

export function requireIlpEndpoint(): string {
  const endpoint = MULTI_CHAIN_RPC_CONFIG.ilp.connectorEndpoint;
  if (!endpoint) {
    throw new Error(
      'ILP connector is not configured yet. Set ILP_CONNECTOR_URL to the connector server URL (the Render deployment) in Secrets.',
    );
  }
  return endpoint;
}

const FETCH_TIMEOUT_MS = 8000;

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWithTimeout<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchJson<T>(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function jsonRpc(url: string, method: string): Promise<unknown> {
  const data = await fetchJsonWithTimeout<{ result?: unknown; error?: { message?: string } }>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }),
  });
  if (data.error) {
    throw new Error(data.error.message || 'JSON-RPC error');
  }
  if (data.result === undefined) {
    throw new Error('empty JSON-RPC result');
  }
  return data.result;
}

export type ChainTipChain = 'ethereum' | 'solana' | 'bitcoin' | 'cosmos';

export async function queryChainTip(chain: ChainTipChain): Promise<string> {
  try {
    if (chain === 'ethereum') {
      const result = await jsonRpc(MULTI_CHAIN_RPC_CONFIG.ethereum.rpc, 'eth_blockNumber');
      const block = parseInt(String(result), 16);
      if (Number.isNaN(block)) throw new Error('bad block number');
      return `EVM Block #${block}`;
    }
    if (chain === 'solana') {
      const result = await jsonRpc(MULTI_CHAIN_RPC_CONFIG.solana.rpc, 'getSlot');
      return `Solana Slot #${result}`;
    }
    if (chain === 'cosmos') {
      const data = await fetchJsonWithTimeout<{ block?: { header?: { height?: string } } }>(
        `${MULTI_CHAIN_RPC_CONFIG.cosmos.rest}/cosmos/base/tendermint/v1beta1/blocks/latest`,
      );
      const height = data.block?.header?.height;
      if (!height) throw new Error('no height in response');
      return `Cosmos Block #${height}`;
    }
    const res = await fetchWithTimeout(`${MULTI_CHAIN_RPC_CONFIG.bitcoin.rpc}/blocks/tip/height`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return `Bitcoin Height #${(await res.text()).trim()}`;
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'unknown error';
    return `${chain}: tip unavailable (${reason})`;
  }
}
