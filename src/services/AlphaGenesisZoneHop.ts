import { GasPrice, SigningStargateClient, StargateClient } from '@cosmjs/stargate';
import { DirectSecp256k1HdWallet } from '@cosmjs/proto-signing';

export interface AlphaGenesisZoneHopConfig {
  rpcUrl: string;
  chainId: string;
  channelId: string;
  denom: string;
  addressPrefix: string;
  counterpartyAddress: string;
  counterpartyChainId: string;
  counterpartyRpcUrl: string;
  ibcVoucherDenom: string;
}

export const ALPHA_GENESIS_ZONE_INFO = {
  name: 'Alpha Genesis Zone',
  chainId: 'alphagenesiszone',
  addressPrefix: 'alpha',
  denom: 'stake',
  restartedDate: '2026-12-02',
  defaultRpcUrl: 'http://localhost:26657',
  htlcModule: {
    status: 'built_and_tested' as const,
    supportedFlows: ['create', 'claim with preimage', 'refund after expiry'],
    enforcedGuards: ['wrong preimage refused', 'double claim refused', 'early refund refused'],
  },
  ibc: {
    counterpartyChainId: 'alpha-counterparty',
    counterpartyRpcUrl: 'http://localhost:26667',
    channelId: 'channel-0',
    connectionId: 'connection-0',
    clientId: '07-tendermint-0',
    portId: 'transfer',
    relayer: 'Hermes v1.13.2',
    voucherDenom: 'ibc/C053D637CCA2A2BA030E2C5EE1B28A16F71CCB0E45E8BE52766DC1B241B77878',
    roundTripReconciled: '1000stake',
  },
  zoneAccounts: {
    validator: 'alpha1amdk3pu67xazr96h2uh4e9s9frfzjcsc53wt6j',
    relayer: 'alpha1ygckyuzqcqzmfsaujvc8euj37jv57a3cm76xvc',
    bob: 'alpha1y4jckz0st0n8qc6u3mgmal73fwlf69wnxm7apa',
  },
  counterpartyAccounts: {
    validator: 'alpha1hk95qwnu0wwzzvjn7ughhx9ysg43q047xg4kq7',
    relayer: 'alpha1uaxj7re93rn2j29pxpfdxzkuk7qwswcs65y9vd',
  },
  relatedAddresses: {
    sepoliaBasketDeployer: '0xd352D7F6a82265923D1Ce2CE17d6b73D3CaF46ef',
  },
  roadmapSteps: [
    { step: 1, title: 'Chain built (alphagenesiszone)', status: 'done' as const },
    { step: 2, title: 'HTLC module built & tested', status: 'done' as const },
    { step: 3, title: 'Devnet running & producing blocks (Dec 2, 2026)', status: 'done' as const },
    { step: 4, title: 'IBC channel-0 open & 1000stake round trip reconciled', status: 'done' as const },
    { step: 5, title: 'Fund the hop wallet (alpha1...)', status: 'next' as const },
    { step: 6, title: 'Hop config + ALPHA_ZONE_MNEMONIC in Secrets', status: 'pending' as const },
    { step: 7, title: 'Run one full IBC packet test', status: 'pending' as const },
    { step: 8, title: 'Public testnet RPC endpoint (mainnet last)', status: 'pending' as const },
  ],
} as const;

export function createDefaultZoneHopConfig(): AlphaGenesisZoneHopConfig {
  return {
    rpcUrl: ALPHA_GENESIS_ZONE_INFO.defaultRpcUrl,
    chainId: ALPHA_GENESIS_ZONE_INFO.chainId,
    channelId: ALPHA_GENESIS_ZONE_INFO.ibc.channelId,
    denom: ALPHA_GENESIS_ZONE_INFO.denom,
    addressPrefix: ALPHA_GENESIS_ZONE_INFO.addressPrefix,
    counterpartyAddress: '',
    counterpartyChainId: ALPHA_GENESIS_ZONE_INFO.ibc.counterpartyChainId,
    counterpartyRpcUrl: ALPHA_GENESIS_ZONE_INFO.ibc.counterpartyRpcUrl,
    ibcVoucherDenom: ALPHA_GENESIS_ZONE_INFO.ibc.voucherDenom,
  };
}

export function loadServerZoneHopConfig(): AlphaGenesisZoneHopConfig & { mnemonicConfigured: boolean } {
  const env = typeof process !== 'undefined' && process.env ? process.env : {};
  const defaults = createDefaultZoneHopConfig();
  return {
    ...defaults,
    rpcUrl: (env.ALPHA_ZONE_RPC_URL || defaults.rpcUrl).trim(),
    counterpartyRpcUrl: (env.ALPHA_ZONE_COUNTERPARTY_RPC_URL || defaults.counterpartyRpcUrl).trim(),
    counterpartyAddress: (env.ALPHA_ZONE_COUNTERPARTY_ADDRESS || '').trim(),
    mnemonicConfigured: Boolean(env.ALPHA_ZONE_MNEMONIC && env.ALPHA_ZONE_MNEMONIC.trim().length > 0),
  };
}

export function isValidAlphaZoneAddress(address: string): boolean {
  return /^alpha1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{38,58}$/.test(address.trim());
}

export async function deriveZoneHopAddressFromMnemonic(
  mnemonic: string,
  prefix: string = ALPHA_GENESIS_ZONE_INFO.addressPrefix
): Promise<string> {
  const clean = mnemonic.trim().toLowerCase().replace(/\s+/g, ' ');
  const wallet = await DirectSecp256k1HdWallet.fromMnemonic(clean, { prefix });
  const [account] = await wallet.getAccounts();
  return account.address;
}

export interface TendermintProbeResult {
  rpcUrl: string;
  live: boolean;
  network: string | null;
  latestBlockHeight: number | null;
  latestBlockTime: string | null;
  error: string | null;
}

export function validateRpcTunnelUrl(rawUrl: string): {
  valid: boolean;
  cleanUrl: string;
  error?: string;
} {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { valid: false, cleanUrl: '', error: 'RPC endpoint URL is empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, cleanUrl: trimmed, error: `Invalid URL format: ${trimmed}` };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'ngrok-free.app.io' ||
    host === 'ngrok-free.app' ||
    host === 'ngrok-free.dev' ||
    host === 'ngrok.io' ||
    host === 'ngrok.app'
  ) {
    return {
      valid: false,
      cleanUrl: trimmed,
      error: `Invalid ngrok tunnel host (${host}): include your active tunnel subdomain and domain (e.g. https://<tunnel-id>.ngrok-free.app).`,
    };
  }

  return { valid: true, cleanUrl: trimmed };
}

export async function probeTendermintRpcStatus(rpcUrl: string): Promise<TendermintProbeResult> {
  const check = validateRpcTunnelUrl(rpcUrl);
  if (!check.valid) {
    return {
      rpcUrl: check.cleanUrl,
      live: false,
      network: null,
      latestBlockHeight: null,
      latestBlockTime: null,
      error: check.error || 'Invalid RPC URL.',
    };
  }

  const cleanUrl = check.cleanUrl;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3200);
  try {
    const resp = await fetch(`${cleanUrl}/status`, {
      signal: ctrl.signal,
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        'ngrok-skip-browser-warning': 'true',
      },
    });
    clearTimeout(timer);
    if (!resp.ok) {
      return {
        rpcUrl: cleanUrl,
        live: false,
        network: null,
        latestBlockHeight: null,
        latestBlockTime: null,
        error: `HTTP ${resp.status}`,
      };
    }

    const contentType = resp.headers.get('content-type') || '';
    const rawBody = await resp.text();
    if (!contentType.includes('application/json') && rawBody.trim().startsWith('<')) {
      return {
        rpcUrl: cleanUrl,
        live: false,
        network: null,
        latestBlockHeight: null,
        latestBlockTime: null,
        error: 'Tunnel returned HTML instead of Tendermint JSON (ensure ngrok forwards directly to port 26657 and tunnel is online).',
      };
    }

    const json = JSON.parse(rawBody) as {
      result?: {
        node_info?: { network?: string };
        sync_info?: { latest_block_height?: string; latest_block_time?: string };
      };
    };
    const network = json.result?.node_info?.network || null;
    const heightNum = Number(json.result?.sync_info?.latest_block_height || 0);
    return {
      rpcUrl: cleanUrl,
      live: Number.isFinite(heightNum) && heightNum > 0,
      network,
      latestBlockHeight: Number.isFinite(heightNum) && heightNum > 0 ? heightNum : null,
      latestBlockTime: json.result?.sync_info?.latest_block_time || null,
      error: null,
    };
  } catch (err) {
    clearTimeout(timer);
    const isLocal = /localhost|127\.0\.0\.1/.test(cleanUrl);
    return {
      rpcUrl: cleanUrl,
      live: false,
      network: null,
      latestBlockHeight: null,
      latestBlockTime: null,
      error: isLocal
        ? 'Local RPC (localhost) is not reachable from the cloud app until an active public/ngrok RPC URL is provided.'
        : err instanceof Error
          ? err.message
          : 'Unable to reach Tendermint RPC',
    };
  }
}

export async function queryZoneAccountBalance(
  rpcUrl: string,
  address: string,
  denom: string = ALPHA_GENESIS_ZONE_INFO.denom
): Promise<{
  ok: boolean;
  address: string;
  denom: string;
  amount: string;
  allBalances: Array<{ denom: string; amount: string }>;
  error?: string;
}> {
  if (!isValidAlphaZoneAddress(address)) {
    return {
      ok: false,
      address,
      denom,
      amount: '0',
      allBalances: [],
      error: 'Address must be a valid alpha1... Bech32 address.',
    };
  }
  const probe = await probeTendermintRpcStatus(rpcUrl);
  if (!probe.live) {
    return {
      ok: false,
      address,
      denom,
      amount: '0',
      allBalances: [],
      error: probe.error || 'Alpha Genesis Zone RPC is unreachable.',
    };
  }
  let client: StargateClient | null = null;
  try {
    client = await StargateClient.connect(rpcUrl);
    const balances = await client.getAllBalances(address);
    const match = balances.find((b) => b.denom === denom);
    return {
      ok: true,
      address,
      denom,
      amount: match?.amount || '0',
      allBalances: balances.map((b) => ({ denom: b.denom, amount: b.amount })),
    };
  } catch (err) {
    return {
      ok: false,
      address,
      denom,
      amount: '0',
      allBalances: [],
      error: err instanceof Error ? err.message : 'Failed to query Zone balances.',
    };
  } finally {
    client?.disconnect();
  }
}

export async function sendZoneIbcHopPacket(params: {
  mnemonic: string;
  config: AlphaGenesisZoneHopConfig;
  amount: string;
  counterpartyAddress?: string;
  memo?: string;
}): Promise<{
  ok: boolean;
  txHash?: string;
  fromAddress?: string;
  toAddress?: string;
  amount?: string;
  denom?: string;
  channelId?: string;
  height?: number;
  error?: string;
}> {
  const cleanTarget = (params.counterpartyAddress || params.config.counterpartyAddress || '').trim();
  if (!isValidAlphaZoneAddress(cleanTarget)) {
    return {
      ok: false,
      error:
        'Counterparty destination address (alpha1...) is not set or invalid. Configure ALPHA_ZONE_COUNTERPARTY_ADDRESS or enter a funded alpha1... recipient.',
    };
  }
  const cleanAmt = params.amount.trim();
  if (!/^\d+$/.test(cleanAmt) || BigInt(cleanAmt) <= 0n) {
    return {
      ok: false,
      error: 'Packet amount must be a positive integer in base denom (stake).',
    };
  }

  const probe = await probeTendermintRpcStatus(params.config.rpcUrl);
  if (!probe.live) {
    return {
      ok: false,
      error: probe.error || 'Alpha Genesis Zone RPC is unreachable.',
    };
  }

  let client: SigningStargateClient | null = null;
  try {
    const cleanMnemonic = params.mnemonic.trim().toLowerCase().replace(/\s+/g, ' ');
    const wallet = await DirectSecp256k1HdWallet.fromMnemonic(cleanMnemonic, {
      prefix: params.config.addressPrefix,
    });
    const [account] = await wallet.getAccounts();
    client = await SigningStargateClient.connectWithSigner(params.config.rpcUrl, wallet, {
      gasPrice: GasPrice.fromString(`0.025${params.config.denom}`),
    });

    const timeoutTimestampNs = (BigInt(Date.now()) + 120_000n) * 1_000_000n;
    const result = await client.sendIbcTokens(
      account.address,
      cleanTarget,
      { denom: params.config.denom, amount: cleanAmt },
      ALPHA_GENESIS_ZONE_INFO.ibc.portId,
      params.config.channelId,
      undefined,
      Number(timeoutTimestampNs / 1_000_000_000n),
      'auto',
      params.memo || 'Alpha Genesis Zone IBC hop packet'
    );

    if (result.code !== 0) {
      return {
        ok: false,
        fromAddress: account.address,
        toAddress: cleanTarget,
        error: result.rawLog || `IBC transfer failed with code ${result.code}`,
      };
    }

    return {
      ok: true,
      txHash: result.transactionHash,
      fromAddress: account.address,
      toAddress: cleanTarget,
      amount: cleanAmt,
      denom: params.config.denom,
      channelId: params.config.channelId,
      height: result.height,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'IBC hop packet execution failed.',
    };
  } finally {
    client?.disconnect();
  }
}
