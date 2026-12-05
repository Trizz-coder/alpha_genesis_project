export interface PlatformRuntimeReport {
  userAgentSummary: string;
  pwaStandalone: boolean;
  serviceWorkerSupported: boolean;
  webCryptoSupported: boolean;
  webUsbHardwareWallet: boolean;
  webHidHardwareWallet: boolean;
  webAuthnBiometrics: boolean;
  evmInjected: boolean;
  polkadotInjected: boolean;
  solanaInjected: boolean;
  keplrInjected: boolean;
  desktopElectron: boolean;
  desktopTauri: boolean;
  mobileCapacitor: boolean;
  mobileReactNative: boolean;
}

export function detectPlatformCapabilities(): PlatformRuntimeReport {
  if (typeof window === 'undefined') {
    return {
      userAgentSummary: 'Node.js / Server Runtime',
      pwaStandalone: false,
      serviceWorkerSupported: false,
      webCryptoSupported: true,
      webUsbHardwareWallet: false,
      webHidHardwareWallet: false,
      webAuthnBiometrics: false,
      evmInjected: false,
      polkadotInjected: false,
      solanaInjected: false,
      keplrInjected: false,
      desktopElectron: false,
      desktopTauri: false,
      mobileCapacitor: false,
      mobileReactNative: false,
    };
  }

  const win = window as unknown as {
    ethereum?: unknown;
    injectedWeb3?: Record<string, unknown>;
    solana?: unknown;
    keplr?: unknown;
    __TAURI__?: unknown;
    Capacitor?: unknown;
    ReactNativeWebView?: unknown;
    process?: { versions?: { electron?: string } };
  };

  const nav = navigator as unknown as {
    usb?: unknown;
    hid?: unknown;
    standalone?: boolean;
  };

  return {
    userAgentSummary: navigator.platform || 'Web Browser',
    pwaStandalone:
      window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true,
    serviceWorkerSupported: 'serviceWorker' in navigator,
    webCryptoSupported: Boolean(window.crypto && window.crypto.subtle),
    webUsbHardwareWallet: Boolean(nav.usb),
    webHidHardwareWallet: Boolean(nav.hid),
    webAuthnBiometrics: Boolean(window.PublicKeyCredential),
    evmInjected: Boolean(win.ethereum),
    polkadotInjected: Boolean(win.injectedWeb3 && Object.keys(win.injectedWeb3).length > 0),
    solanaInjected: Boolean(win.solana),
    keplrInjected: Boolean(win.keplr),
    desktopElectron: Boolean(win.process?.versions?.electron),
    desktopTauri: Boolean(win.__TAURI__),
    mobileCapacitor: Boolean(win.Capacitor),
    mobileReactNative: Boolean(win.ReactNativeWebView),
  };
}

export interface PlatformAdapterTab {
  id: 'web_extensions' | 'mobile_ios_android' | 'desktop_hardware' | 'backend_cli' | 'smart_contracts';
  label: string;
  target: string;
  filename: string;
  description: string;
  code: string;
}

export const PLATFORM_ADAPTER_CODE: PlatformAdapterTab[] = [
  {
    id: 'web_extensions',
    label: 'Web & Extensions',
    target: 'Chrome · Firefox · Safari · Brave · PWA',
    filename: 'adapters/webUniversalProvider.ts',
    description:
      'Unified browser & PWA provider probing MetaMask/Rabby (EIP-1193), Polkadot.js/Talisman/SubWallet, Phantom (Solana), Keplr (Cosmos), and WebUSB/WebHID Ledger transport.',
    code: `// adapters/webUniversalProvider.ts
export interface UniversalAccounts {
  evm?: string;
  substrate?: string;
  solana?: string;
  cosmos?: string;
}

export async function connectAllBrowserWallets(): Promise<UniversalAccounts> {
  const accounts: UniversalAccounts = {};
  const win = window as any;

  // 1. Ethereum / EVM L2s (EIP-1193: MetaMask, Coinbase Wallet, Rabby)
  if (win.ethereum) {
    const evmAddrs: string[] = await win.ethereum.request({ method: 'eth_requestAccounts' });
    accounts.evm = evmAddrs[0];
  }

  // 2. Polkadot / Substrate (Polkadot.{js}, Talisman, SubWallet)
  if (win.injectedWeb3) {
    const firstExtKey = Object.keys(win.injectedWeb3)[0];
    if (firstExtKey) {
      const ext = await win.injectedWeb3[firstExtKey].enable('AlphaGenesis');
      const subAccs = await ext.accounts.get();
      accounts.substrate = subAccs[0]?.address;
    }
  }

  // 3. Solana SVM (Phantom / Solflare)
  if (win.solana?.connect) {
    const resp = await win.solana.connect();
    accounts.solana = resp.publicKey?.toString();
  }

  // 4. Cosmos IBC (Keplr / Leap)
  if (win.keplr?.enable) {
    await win.keplr.enable('cosmoshub-4');
    const signer = win.keplr.getOfflineSigner('cosmoshub-4');
    const cosmosAccs = await signer.getAccounts();
    accounts.cosmos = cosmosAccs[0]?.address;
  }

  return accounts;
}`,
  },
  {
    id: 'mobile_ios_android',
    label: 'iOS & Android',
    target: 'React Native · Expo · Capacitor · Swift/Kotlin',
    filename: 'adapters/mobileNativeBridge.ts',
    description:
      'Mobile enclave key storage (iOS Keychain / Android Keystore via Expo SecureStore or Capacitor) plus BIP-21 / EIP-681 / WalletConnect v2 universal deep-link signing.',
    code: `// adapters/mobileNativeBridge.ts
import { deriveMultiChainAccounts } from '../src/engine/multichainCrypto';

export interface MobileVaultStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

// Works with Expo SecureStore, React Native Keychain, or Capacitor Preferences
export async function bootstrapMobileMultiChainWallet(
  secureStore: MobileVaultStorage,
  biometricLabel = 'AlphaGenesisVaultKey'
) {
  let mnemonic = await secureStore.getItem(biometricLabel);
  if (!mnemonic) {
    const fresh = await deriveMultiChainAccounts(undefined, 24);
    await secureStore.setItem(biometricLabel, fresh.mnemonic);
    return fresh;
  }
  return deriveMultiChainAccounts(mnemonic, 24);
}

export function buildDeepLinkPaymentUri(params: {
  chain: 'bitcoin' | 'ethereum' | 'solana' | 'polkadot';
  recipient: string;
  amount: string;
}): string {
  switch (params.chain) {
    case 'bitcoin':
      return \`bitcoin:\${params.recipient}?amount=\${params.amount}\`;
    case 'ethereum':
      return \`ethereum:\${params.recipient}?value=\${params.amount}\`;
    case 'solana':
      return \`solana:\${params.recipient}?amount=\${params.amount}\`;
    case 'polkadot':
      return \`substrate:\${params.recipient}?amount=\${params.amount}\`;
  }
}`,
  },
  {
    id: 'desktop_hardware',
    label: 'Desktop & Hardware',
    target: 'Electron · Tauri · Ledger WebHID · macOS/Win/Linux',
    filename: 'adapters/desktopTauriElectron.ts',
    description:
      'Zero-trust desktop IPC signer for Electron/Tauri where private keys live in OS-level memory/keystore, plus Ledger WebHID APDU transport detection.',
    code: `// adapters/desktopTauriElectron.ts
export async function requestLedgerHidTransport() {
  const nav = navigator as unknown as { hid?: { requestDevice: (opts: unknown) => Promise<any[]> } };
  if (!nav.hid) {
    throw new Error('WebHID requires Chromium Desktop or Electron/Tauri webview');
  }
  // Ledger USB Vendor ID 0x2c97 (Nano S / Nano S Plus / Nano X / Stax)
  const devices = await nav.hid.requestDevice({
    filters: [{ vendorId: 0x2c97 }],
  });
  return devices.map((d) => ({
    productName: d.productName,
    vendorId: d.vendorId,
    productId: d.productId,
    opened: d.opened,
  }));
}

// Tauri Rust Command Bridge Example (src-tauri/src/main.rs):
// #[tauri::command]
// fn sign_substrate_extrinsic(payload_hex: String) -> Result<String, String> {
//     // Sign inside native Rust sr25519 keyring without exposing mnemonic to WebView
//     Ok(signed_hex)
// }`,
  },
  {
    id: 'backend_cli',
    label: 'Backend, Node & CLI',
    target: 'Node.js Express · Docker · @polkadot/api · JSON-RPC',
    filename: 'adapters/multiChainRpcClient.ts',
    description:
      'Production JSON-RPC & WebSocket relayer connecting Bitcoin Core, Ethereum JSON-RPC, Polkadot Substrate WsProvider, Solana JSON-RPC, and Cosmos Tendermint.',
    code: `// adapters/multiChainRpcClient.ts — FIXED version (2026-12-01)
function env(name: string): string | undefined {
  if (typeof process !== 'undefined' && process.env) {
    return process.env[name];
  }
  return undefined;
}

export const MULTI_CHAIN_RPC_CONFIG = {
  bitcoin: { network: 'mainnet', rpc: env('BTC_RPC_URL') || 'https://mempool.space/api' },
  ethereum: { chainId: 1, rpc: env('ETH_RPC_URL') || 'https://eth.llamarpc.com' },
  polkadot: { ss58: 42, ws: env('DOT_WS_URL') || 'wss://rpc.polkadot.io' },
  solana: { cluster: 'mainnet-beta', rpc: env('SOL_RPC_URL') || 'https://api.mainnet-beta.solana.com' },
  cosmos: { chainId: 'cosmoshub-4', rest: env('COSMOS_REST_URL') || 'https://cosmos-rest.publicnode.com' },
  ilp: { connectorEndpoint: env('ILP_CONNECTOR_URL') || null },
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

async function jsonRpc(url: string, method: string): Promise<unknown> {
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }),
  });
  if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
  const data = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (data.error) throw new Error(data.error.message || 'JSON-RPC error');
  if (data.result === undefined) throw new Error('empty JSON-RPC result');
  return data.result;
}

export type ChainTipChain = 'ethereum' | 'solana' | 'bitcoin' | 'cosmos';

export async function queryChainTip(chain: ChainTipChain): Promise<string> {
  try {
    if (chain === 'ethereum') {
      const result = await jsonRpc(MULTI_CHAIN_RPC_CONFIG.ethereum.rpc, 'eth_blockNumber');
      const block = parseInt(String(result), 16);
      if (Number.isNaN(block)) throw new Error('bad block number');
      return \`EVM Block #\${block}\`;
    }
    if (chain === 'solana') {
      const result = await jsonRpc(MULTI_CHAIN_RPC_CONFIG.solana.rpc, 'getSlot');
      return \`Solana Slot #\${result}\`;
    }
    if (chain === 'cosmos') {
      const res = await fetchWithTimeout(
        \`\${MULTI_CHAIN_RPC_CONFIG.cosmos.rest}/cosmos/base/tendermint/v1beta1/blocks/latest\`,
      );
      if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
      const data = (await res.json()) as { block?: { header?: { height?: string } } };
      const height = data.block?.header?.height;
      if (!height) throw new Error('no height in response');
      return \`Cosmos Block #\${height}\`;
    }
    const res = await fetchWithTimeout(\`\${MULTI_CHAIN_RPC_CONFIG.bitcoin.rpc}/blocks/tip/height\`);
    if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
    return \`Bitcoin Height #\${(await res.text()).trim()}\`;
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'unknown error';
    return \`\${chain}: tip unavailable (\${reason})\`;
  }
}`,
  },
  {
    id: 'smart_contracts',
    label: 'On-Chain Runtimes',
    target: 'EVM Solidity · Substrate Rust · Solana Anchor · CosmWasm',
    filename: 'adapters/crossRuntimeContracts.rs',
    description:
      'Side-by-side contract & pallet entrypoints verifying the same 1:1 reserve-backed wrapped settlement across EVM, Substrate FRAME, Solana SVM, and CosmWasm.',
    code: `// 1. EVM Solidity: contracts/AlphaGenesisWrapper.sol
// function wrapNative() external payable nonReentrant { ... _mint(msg.sender, msg.value); }

// 2. Substrate FRAME Rust: pallets/alpha-genesis/src/lib.rs
// pub fn settle_ilp_claim(origin, claim_id: [u8; 32], preimage: [u8; 32], beneficiary: T::AccountId)

// 3. Solana Anchor (Rust): programs/alpha_genesis_svm/src/lib.rs
// pub fn settle_htlc_claim(ctx: Context<SettleClaim>, claim_id: [u8; 32], preimage: [u8; 32]) -> Result<()> {
//     let hash = anchor_lang::solana_program::hash::hash(&preimage);
//     require!(hash.to_bytes() == ctx.accounts.claim.hashlock, ErrorCode::InvalidPreimage);
//     Ok(())
// }

// 4. CosmWasm (Rust): contracts/alpha-genesis-ibc/src/contract.rs
// pub fn execute_ibc_voucher(deps: DepsMut, env: Env, preimage: Binary) -> Result<Response, ContractError> {
//     let digest = sha2::Sha256::digest(preimage.as_slice());
//     Ok(Response::new().add_attribute("action", "settle_voucher"))
// }`,
  },
];
