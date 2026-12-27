// Steps 5-8 (hop wallet funding, hop config/secrets, IBC packet test,
// public testnet RPC) — honest status only. Nothing here marks a step done
// without live evidence; funding and the mnemonic are Travis's actions.
export type ZoneStepStatus = 'done' | 'ready' | 'blocked' | 'unknown';

export interface ZoneStep {
  step: number;
  title: string;
  status: ZoneStepStatus;
  detail: string;
  travisAction: string | null;
}

export interface ZoneStepsInput {
  hopAddress: string | null;
  hopAddressValid: boolean;
  mnemonicConfigured: boolean;
  mnemonicValid: boolean;
  counterpartyAddressConfigured: boolean;
  counterpartyAddressValid: boolean;
  rpcConfigured: boolean;
  rpcUrlValid: boolean;
  rpcLive: boolean;
  rpcNetwork: string | null;
  expectedChainId: string;
  counterpartyRpcLive: boolean;
  publicRpcConfigured: boolean;
  publicRpcUrl: string | null;
  publicRpcLive: boolean;
  balanceChecked: boolean;
  balanceAmount: string | null;
  minBalance: string;
  denom: string;
  ibcTestTxHash: string | null;
}

export function isPublicHttpsRpc(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h !== 'localhost' && !h.endsWith('.local') && !h.endsWith('.internal') && h.includes('.');
  } catch { return false; }
}

export type ZoneConfigState = 'unset' | 'set-invalid' | 'set-valid';

export interface ZoneConfigSummaryInput {
  mnemonicConfigured: boolean;
  mnemonicValid: boolean;
  counterpartyAddressConfigured: boolean;
  counterpartyAddressValid: boolean;
  hopAddress: string | null;
  rpcConfigured: boolean;
  rpcUrlValid: boolean;
  publicRpcConfigured: boolean;
}

export interface ZoneConfigSummary extends ZoneConfigSummaryInput {
  mnemonicState: ZoneConfigState;
  counterpartyState: ZoneConfigState;
  hopAddressConfigured: boolean;
  /** Mnemonic + counterparty + derived hop are usable; RPC liveness is separate. */
  configReady: boolean;
  summary: string;
}

const stateOf = (configured: boolean, valid: boolean): ZoneConfigState =>
  !configured ? 'unset' : valid ? 'set-valid' : 'set-invalid';

/**
 * The one truthful zone-config summary shared by /api/zone/status,
 * /api/server/keys-status (Diagnostics) and /api/ops/capabilities.
 * Before this, Diagnostics had no zone fields at all and the zone
 * screen rendered a not-yet-loaded/failed fetch as "unset", so the
 * same live env read as configured in one place and unset in another.
 * Booleans + public hop address only — never secret values.
 */
export function buildZoneConfigSummary(i: ZoneConfigSummaryInput): ZoneConfigSummary {
  const mnemonicState = stateOf(i.mnemonicConfigured, i.mnemonicValid);
  const counterpartyState = stateOf(i.counterpartyAddressConfigured, i.counterpartyAddressValid);
  const hopAddressConfigured = Boolean(i.hopAddress);
  const configReady = mnemonicState === 'set-valid' && counterpartyState === 'set-valid' && hopAddressConfigured;
  const rpc = i.rpcConfigured ? (i.rpcUrlValid ? 'set' : 'set-invalid') : 'unset (localhost default)';
  return {
    ...i, mnemonicState, counterpartyState, hopAddressConfigured, configReady,
    summary: `ALPHA_ZONE_MNEMONIC=${mnemonicState}, ALPHA_ZONE_COUNTERPARTY_ADDRESS=${counterpartyState}, hop=${hopAddressConfigured ? i.hopAddress : 'unset'}, ALPHA_ZONE_RPC_URL=${rpc}, publicRpc=${i.publicRpcConfigured ? 'set' : 'unset'}. Values never shown.`,
  };
}

export function mnemonicWordCountOk(mnemonic: string): boolean {
  const n = mnemonic.trim().split(/\s+/).filter(Boolean).length;
  return [12, 15, 18, 21, 24].includes(n);
}

export function buildZoneSteps(i: ZoneStepsInput): ZoneStep[] {
  const funded = i.balanceChecked && i.balanceAmount !== null &&
    BigInt(i.balanceAmount) >= BigInt(i.minBalance);
  const configOk = i.mnemonicConfigured && i.mnemonicValid &&
    i.counterpartyAddressConfigured && i.counterpartyAddressValid &&
    i.rpcConfigured && i.rpcUrlValid;
  const rpcMatches = !i.rpcNetwork || i.rpcNetwork === i.expectedChainId;
  const packetReady = funded && configOk && i.rpcLive && rpcMatches;
  const publicOk = i.publicRpcConfigured && i.publicRpcLive && rpcMatches;
  return [
    { step: 5, title: 'Fund the hop wallet (alpha1...)',
      status: funded ? 'done' : i.balanceChecked ? 'blocked' : 'unknown',
      detail: funded
        ? `Hop wallet holds ${i.balanceAmount}${i.denom} (>= ${i.minBalance}${i.denom} needed).`
        : i.balanceChecked
          ? `Hop wallet balance ${i.balanceAmount ?? '0'}${i.denom} is below ${i.minBalance}${i.denom}.`
          : i.hopAddress
            ? 'Balance not checked yet (RPC unreachable or not live).'
            : 'Hop wallet address unknown until Step 6 mnemonic is set (or ALPHA_ZONE_HOP_ADDRESS).',
      travisAction: funded ? null
        : `Send at least ${i.minBalance}${i.denom} (testnet stake, no real money) from a funded devnet key to the hop alpha1... address shown in the app. See docs/zone-steps-5-8.md.` },
    { step: 6, title: 'Hop config + ALPHA_ZONE_MNEMONIC in Secrets',
      status: configOk ? 'done' : 'blocked',
      detail: `mnemonic=${i.mnemonicConfigured ? (i.mnemonicValid ? 'set+valid' : 'set but invalid') : 'unset'}, counterparty=${i.counterpartyAddressConfigured ? (i.counterpartyAddressValid ? 'set+valid' : 'set but invalid') : 'unset'}, rpc=${i.rpcConfigured ? (i.rpcUrlValid ? 'set+valid' : 'set but invalid') : 'unset (localhost default)'}. Values never shown.`,
      travisAction: configOk ? null
        : `In Render > alpha-genesis-env fix only: ${[
            !i.mnemonicConfigured ? 'add ALPHA_ZONE_MNEMONIC (Render only, never chat)' : !i.mnemonicValid ? 'replace ALPHA_ZONE_MNEMONIC with valid recovery words (Render only, never chat)' : null,
            !i.counterpartyAddressConfigured ? 'add ALPHA_ZONE_COUNTERPARTY_ADDRESS (alpha1...)' : !i.counterpartyAddressValid ? 'fix ALPHA_ZONE_COUNTERPARTY_ADDRESS to a valid alpha1... address' : null,
            !i.rpcConfigured ? 'add ALPHA_ZONE_RPC_URL (https public RPC)' : !i.rpcUrlValid ? 'fix ALPHA_ZONE_RPC_URL to a valid https public RPC URL' : null,
          ].filter(Boolean).join('; ')}.` },
    { step: 7, title: 'Run one full IBC packet test',
      status: i.ibcTestTxHash ? 'done' : packetReady ? 'ready' : 'blocked',
      detail: i.ibcTestTxHash
        ? `Recorded IBC test tx: ${i.ibcTestTxHash}`
        : packetReady
          ? 'Dry-run passes; owner can broadcast one live packet (capped test amount).'
          : 'Waiting on Steps 5+6 and a live zone RPC. Dry-run endpoint reports each blocker.',
      travisAction: i.ibcTestTxHash ? null
        : 'Sign in as Owner, run Dry-run, then Send. After success set ALPHA_ZONE_IBC_TEST_TX_HASH in Render to record completion.' },
    { step: 8, title: 'Public testnet RPC endpoint (mainnet last)',
      status: publicOk ? 'done' : i.publicRpcConfigured ? 'blocked' : 'unknown',
      detail: publicOk
        ? `Public testnet RPC live: ${i.publicRpcUrl} (network ${i.rpcNetwork ?? i.expectedChainId}).`
        : i.publicRpcConfigured
          ? `Public RPC configured (${i.publicRpcUrl}) but not answering as ${i.expectedChainId} yet.`
          : 'No public https RPC configured; localhost RPC cannot be reached by the cloud app or the public.',
      travisAction: publicOk ? null
        : 'Expose devnet Tendermint RPC (26657) via a stable https endpoint/tunnel or VPS, set ALPHA_ZONE_PUBLIC_RPC_URL (and ALPHA_ZONE_RPC_URL) in Render. Testnet only — mainnet last.' },
  ];
}

export function dryRunBlockers(i: ZoneStepsInput, amount: string, recipientValid: boolean): string[] {
  const b: string[] = [];
  if (!i.mnemonicConfigured) b.push('ALPHA_ZONE_MNEMONIC unset in Render (Step 6).');
  else if (!i.mnemonicValid) b.push('ALPHA_ZONE_MNEMONIC set but not a valid mnemonic/address derivation failed.');
  if (!recipientValid) b.push('Counterparty recipient is not a valid alpha1... address.');
  if (!/^\d+$/.test(amount) || BigInt(amount || '0') <= 0n) b.push('Amount must be a positive integer of stake.');
  else if (BigInt(amount) > 10000n) b.push('Amount exceeds 10000stake test cap.');
  if (!i.rpcLive) b.push('Zone RPC not live/reachable from server (Step 8 public RPC may be needed).');
  if (i.rpcNetwork && i.rpcNetwork !== i.expectedChainId) b.push(`RPC network ${i.rpcNetwork} != ${i.expectedChainId}.`);
  if (i.balanceChecked && i.balanceAmount !== null && /^\d+$/.test(amount) &&
      BigInt(i.balanceAmount) < BigInt(amount)) b.push(`Hop balance ${i.balanceAmount}${i.denom} < amount ${amount}${i.denom} (Step 5 funding).`);
  if (!i.balanceChecked) b.push('Hop balance unchecked (RPC/address unavailable) — funding unverified.');
  return b;
}
