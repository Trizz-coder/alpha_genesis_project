import React, { useEffect, useRef, useState } from 'react';
import * as bip39 from 'bip39';
import BIP32Factory from 'bip32';
import * as ecc from 'tiny-secp256k1';
import * as bitcoin from 'bitcoinjs-lib';
import { HDNodeWallet, JsonRpcProvider, formatEther, isAddress, parseUnits } from 'ethers';
import { Keypair } from '@solana/web3.js';
import { derivePath as deriveSolanaPath } from 'ed25519-hd-key';
import {
  cryptoWaitReady,
  encodeAddress,
  mnemonicToMiniSecret,
  sr25519PairFromSeed,
} from '@polkadot/util-crypto';
import {
  Secp256k1,
  Slip10,
  Slip10Curve,
  ripemd160,
  sha256,
  stringToPath,
} from '@cosmjs/crypto';
import { toBech32 } from '@cosmjs/encoding';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  QrCode,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { AlphaGenesisLogo } from './AlphaGenesisLogo';
import { TokenBadge } from './TokenBadges';
import {
  DEFAULT_RPCS,
  fetchBitcoinFeeRate,
  sendBitcoin,
  sendCosmos,
  sendDot,
  sendEth,
  sendSol,
  unwrapAgw,
  wrapErc20Agw,
  wrapNativeEth,
} from './AlphaGenesisWalletSigning';
import { alphaGenesisNetworkConfig, genesisKeyWalletIdentity } from '../engine/walletIdentity';

export { alphaGenesisNetworkConfig, genesisKeyWalletIdentity };

// ============================================================================
// Genesis Key Wallet (Alpha Genesis Universal HD Multi-Chain Wallet)
// - One 24-word BIP39 seed phrase derives native addresses on 6 chains:
//     Bitcoin (m/84'/0'/0'/0/0 -> bc1q...)
//     Ethereum / EVM (m/44'/60'/0'/0/0 -> 0x...)
//     Solana (m/44'/501'/0'/0' -> Base58)
//     Polkadot (sr25519 mini-secret -> SS58 prefix 42)
//     Cosmos Hub (m/44'/118'/0'/0/0 -> cosmos1...)
//     Alpha Genesis Zone (m/44'/118'/0'/0/0 -> alpha1...)
// - Security: seed phrase & private keys NEVER leave this device or component.
//   Encrypted in localStorage ('alpha-genesis-wallet-v1') using Web Crypto
//   PBKDF2 (SHA-256, 100,000 iterations) + AES-GCM (256-bit).
// - Scope: address derivation and receiving only (no send / tx signing here).
// ============================================================================

export type ChainId =
  | 'bitcoin'
  | 'ethereum'
  | 'solana'
  | 'polkadot'
  | 'cosmos'
  | 'alpha';

export interface DerivedAddress {
  chain: ChainId;
  name: string;
  symbol: string;
  path: string;
  address: string;
  publicKeyHex: string;
}

export interface WalletAddresses {
  bitcoin: DerivedAddress;
  ethereum: DerivedAddress;
  solana: DerivedAddress;
  polkadot: DerivedAddress;
  cosmos: DerivedAddress;
  alpha: DerivedAddress;
}

export const CHAINS: ReadonlyArray<{
  id: ChainId;
  name: string;
  symbol: string;
  path: string;
  badgeTicker: string;
}> = [
  { id: 'bitcoin', name: 'Bitcoin', symbol: 'BTC', path: "m/84'/0'/0'/0/0", badgeTicker: 'BTC' },
  { id: 'ethereum', name: 'Ethereum', symbol: 'ETH', path: "m/44'/60'/0'/0/0", badgeTicker: 'ETH' },
  { id: 'solana', name: 'Solana', symbol: 'SOL', path: "m/44'/501'/0'/0'", badgeTicker: 'SOL' },
  { id: 'polkadot', name: 'Polkadot', symbol: 'DOT', path: 'sr25519 mini-secret', badgeTicker: 'DOT' },
  { id: 'cosmos', name: 'Cosmos Hub', symbol: 'ATOM', path: "m/44'/118'/0'/0/0", badgeTicker: 'ATOM' },
  { id: 'alpha', name: 'Alpha Genesis Zone', symbol: 'ALPHA', path: "m/44'/118'/0'/0/0", badgeTicker: 'AGW' },
];

export function shortAddress(address: string): string {
  if (address.length <= 13) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

const STORAGE_KEY = 'alpha-genesis-wallet-v1';
const PBKDF2_ITERATIONS = 100_000;
const bip32 = BIP32Factory(ecc);

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function normalizeMnemonic(phrase: string): string {
  return phrase.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function createMnemonic(): string {
  return bip39.generateMnemonic(256);
}

export function isValidMnemonic(phrase: string): boolean {
  const clean = normalizeMnemonic(phrase);
  if (!clean) return false;
  return bip39.validateMnemonic(clean);
}

export async function deriveAllAddresses(mnemonic: string): Promise<WalletAddresses> {
  const clean = normalizeMnemonic(mnemonic);
  if (!isValidMnemonic(clean)) {
    throw new Error('Invalid BIP39 recovery phrase. Check word spelling and order.');
  }

  const seed = await bip39.mnemonicToSeed(clean);
  const seedBytes = new Uint8Array(seed);
  const seedHex = toHex(seedBytes);

  // 1. Bitcoin BIP84 Native SegWit (bc1q...)
  const btcRoot = bip32.fromSeed(seedBytes, bitcoin.networks.bitcoin);
  const btcChild = btcRoot.derivePath("m/84'/0'/0'/0/0");
  const btcPayment = bitcoin.payments.p2wpkh({
    pubkey: Uint8Array.from(btcChild.publicKey),
    network: bitcoin.networks.bitcoin,
  });
  if (!btcPayment.address) {
    throw new Error('Failed to derive Bitcoin Bech32 address.');
  }

  // 2. Ethereum / EVM (0x...)
  const evmNode = HDNodeWallet.fromSeed(seedBytes).derivePath("m/44'/60'/0'/0/0");

  // 3. Solana (m/44'/501'/0'/0' Ed25519 -> Base58)
  const solDerived = deriveSolanaPath("m/44'/501'/0'/0'", seedHex);
  const solKeypair = await Keypair.fromSeed(Uint8Array.from(solDerived.key));
  const solPubBytes = solKeypair.publicKey.toBytes();

  // 4. Polkadot / Substrate (sr25519 mini-secret, SS58 prefix 42)
  await cryptoWaitReady();
  const dotMiniSecret = mnemonicToMiniSecret(clean);
  const dotPair = sr25519PairFromSeed(dotMiniSecret);
  const dotAddress = encodeAddress(dotPair.publicKey, 42);

  // 5. Cosmos Hub & Alpha Genesis Zone (m/44'/118'/0'/0/0)
  const cosmosPath = stringToPath("m/44'/118'/0'/0/0");
  const { privkey: cosmosPrivKey } = Slip10.derivePath(
    Slip10Curve.Secp256k1,
    seedBytes,
    cosmosPath
  );
  const cosmosKeypair = await Secp256k1.makeKeypair(cosmosPrivKey);
  const cosmosCompressed = Secp256k1.compressPubkey(cosmosKeypair.pubkey);
  const cosmosRawAddr = ripemd160(sha256(cosmosCompressed));
  const cosmosAddress = toBech32('cosmos', cosmosRawAddr);
  const alphaAddress = toBech32('alpha', cosmosRawAddr);

  return {
    bitcoin: {
      chain: 'bitcoin',
      name: 'Bitcoin',
      symbol: 'BTC',
      path: "m/84'/0'/0'/0/0",
      address: btcPayment.address,
      publicKeyHex: `0x${toHex(btcChild.publicKey)}`,
    },
    ethereum: {
      chain: 'ethereum',
      name: 'Ethereum',
      symbol: 'ETH',
      path: "m/44'/60'/0'/0/0",
      address: evmNode.address,
      publicKeyHex: evmNode.publicKey,
    },
    solana: {
      chain: 'solana',
      name: 'Solana',
      symbol: 'SOL',
      path: "m/44'/501'/0'/0'",
      address: solKeypair.publicKey.toBase58(),
      publicKeyHex: `0x${toHex(solPubBytes)}`,
    },
    polkadot: {
      chain: 'polkadot',
      name: 'Polkadot',
      symbol: 'DOT',
      path: 'sr25519 mini-secret',
      address: dotAddress,
      publicKeyHex: `0x${toHex(dotPair.publicKey)}`,
    },
    cosmos: {
      chain: 'cosmos',
      name: 'Cosmos Hub',
      symbol: 'ATOM',
      path: "m/44'/118'/0'/0/0",
      address: cosmosAddress,
      publicKeyHex: `0x${toHex(cosmosCompressed)}`,
    },
    alpha: {
      chain: 'alpha',
      name: 'Alpha Genesis Zone',
      symbol: 'ALPHA',
      path: "m/44'/118'/0'/0/0",
      address: alphaAddress,
      publicKeyHex: `0x${toHex(cosmosCompressed)}`,
    },
  };
}

export function addressList(addresses: WalletAddresses): DerivedAddress[] {
  return [
    addresses.bitcoin,
    addresses.ethereum,
    addresses.solana,
    addresses.polkadot,
    addresses.cosmos,
    addresses.alpha,
  ];
}

interface EncryptedWalletBundle {
  v: 1;
  salt?: string;
  iv?: string;
  data?: string;
  saltB64?: string;
  ivB64?: string;
  cipherB64?: string;
}

function getSubtleCrypto(): SubtleCrypto {
  if (typeof window === 'undefined' || !window.crypto || !window.crypto.subtle) {
    throw new Error(
      'Web Crypto AES-GCM requires a secure HTTPS or localhost browser context.'
    );
  }
  return window.crypto.subtle;
}

async function deriveAesKeyFromPassword(
  password: string,
  salt: Uint8Array,
  usage: KeyUsage[]
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: Uint8Array.from(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usage
  );
}

/** Encrypts the seed phrase with the user's password. Returns a JSON bundle. */
export async function encryptWithPassword(
  plaintext: string,
  password: string
): Promise<string> {
  const subtle = getSubtleCrypto();
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKeyFromPassword(password, salt, ['encrypt']);
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: Uint8Array.from(iv) },
    key,
    encoded
  );
  return JSON.stringify({
    v: 1,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(cipherBuf)),
  });
}

/** Decrypts a JSON bundle. Throws when the password is wrong. */
export async function decryptWithPassword(
  bundle: string | EncryptedWalletBundle,
  password: string
): Promise<string> {
  const subtle = getSubtleCrypto();
  const parsed = (typeof bundle === 'string' ? JSON.parse(bundle) : bundle) as EncryptedWalletBundle;
  if (!parsed || parsed.v !== 1) {
    throw new Error('Unknown wallet backup version.');
  }
  const saltStr = parsed.salt ?? parsed.saltB64;
  const ivStr = parsed.iv ?? parsed.ivB64;
  const dataStr = parsed.data ?? parsed.cipherB64;
  if (!saltStr || !ivStr || !dataStr) {
    throw new Error('Corrupted encrypted wallet vault.');
  }
  const salt = base64ToBytes(saltStr);
  const iv = base64ToBytes(ivStr);
  const cipherBytes = base64ToBytes(dataStr);
  const key = await deriveAesKeyFromPassword(password, salt, ['decrypt']);
  try {
    const plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: Uint8Array.from(iv) },
      key,
      Uint8Array.from(cipherBytes)
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error('Incorrect wallet password or corrupted encrypted vault.');
  }
}

export function hasStoredWallet(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<EncryptedWalletBundle>;
    return Boolean(
      parsed &&
        parsed.v === 1 &&
        (parsed.salt || parsed.saltB64) &&
        (parsed.iv || parsed.ivB64) &&
        (parsed.data || parsed.cipherB64)
    );
  } catch {
    return false;
  }
}

type WalletScreen = 'loading' | 'none' | 'create' | 'import' | 'locked' | 'unlocked';

export interface BuiltInWalletSigningSession {
  addresses: WalletAddresses;
  wrapNativeEth: (args: {
    rpcUrl: string;
    wrapperAddress: string;
    amountEth: string;
  }) => Promise<string>;
  wrapErc20Agw: (args: {
    rpcUrl: string;
    wrapperAddress: string;
    tokenAddress: string;
    amount: string;
  }) => Promise<string>;
  unwrapAgw: (args: {
    rpcUrl: string;
    wrapperAddress: string;
    amountAgw: string;
  }) => Promise<string>;
  sendForCashOut: (args: {
    asset: 'BTC' | 'ETH' | 'SOL' | 'DOT' | 'ATOM';
    toAddress: string;
    amount: number;
  }) => Promise<string>;
}

export interface AlphaGenesisWalletProps {
  /** Called with the real addresses once a wallet is unlocked. */
  onWalletConnected?: (addresses: WalletAddresses) => void;
  /** Called when the wallet is locked or deleted. */
  onWalletDisconnected?: () => void;
  /** App live-trading gate state (must be open to authorize real broadcasts). */
  liveTradingAllowed?: boolean;
  /** Navigates to the Live-Trading Gate settings if the gate is closed. */
  onOpenLiveTradingSettings?: () => void;
  /** Provides scoped in-memory signing callbacks while unlocked (never exposes mnemonic). */
  onSigningSessionReady?: (session: BuiltInWalletSigningSession | null) => void;
}

interface PendingSendConfirmation {
  chain: ChainId;
  chainLabel: string;
  fromAddress: string;
  toAddress: string;
  amountDisplay: string;
  endpointDisplay: string;
  estimatedFeeDisplay: string;
  execute: () => Promise<string>;
}

export const AlphaGenesisWallet: React.FC<AlphaGenesisWalletProps> = ({
  onWalletConnected,
  onWalletDisconnected,
  liveTradingAllowed = false,
  onOpenLiveTradingSettings,
  onSigningSessionReady,
}) => {
  const [screen, setScreen] = useState<WalletScreen>('loading');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create flow state (kept strictly inside this component)
  const [pendingMnemonic, setPendingMnemonic] = useState('');
  const [confirmedSaved, setConfirmedSaved] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');

  // Import flow state
  const [importPhrase, setImportPhrase] = useState('');

  // Unlock flow state
  const [unlockPassword, setUnlockPassword] = useState('');

  // Unlocked session state (NEVER passed outside except public addresses via callback)
  const [unlockedMnemonic, setUnlockedMnemonic] = useState('');
  const [showPhrase, setShowPhrase] = useState(false);
  const [addresses, setAddresses] = useState<WalletAddresses | null>(null);
  const [copiedChain, setCopiedChain] = useState<string | null>(null);
  const [qrTarget, setQrTarget] = useState<DerivedAddress | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Built-in multi-chain Send & Sign state
  const [sendChain, setSendChain] = useState<ChainId>('ethereum');
  const [sendTo, setSendTo] = useState('');
  const [sendAmount, setSendAmount] = useState('');
  const [evmRpcPreset, setEvmRpcPreset] = useState<'mainnet' | 'sepolia' | 'custom'>('sepolia');
  const [customRpcInput, setCustomRpcInput] = useState('');
  const [cosmosDenom, setCosmosDenom] = useState('stake');
  const [pendingSend, setPendingSend] = useState<PendingSendConfirmation | null>(null);
  const [preparingSend, setPreparingSend] = useState(false);
  const [broadcastingSend, setBroadcastingSend] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendTxResult, setSendTxResult] = useState<{
    chain: ChainId;
    txHash: string;
    amountDisplay: string;
    toAddress: string;
  } | null>(null);

  const unlockedMnemonicRef = useRef('');
  unlockedMnemonicRef.current = unlockedMnemonic;
  const liveTradingAllowedRef = useRef(liveTradingAllowed);
  liveTradingAllowedRef.current = liveTradingAllowed;
  const onSigningSessionReadyRef = useRef(onSigningSessionReady);
  onSigningSessionReadyRef.current = onSigningSessionReady;

  const hasUnlockedKey = Boolean(unlockedMnemonic);

  useEffect(() => {
    setScreen(hasStoredWallet() ? 'locked' : 'none');
  }, []);

  useEffect(() => {
    if (screen !== 'unlocked' || !hasUnlockedKey || !addresses) {
      onSigningSessionReadyRef.current?.(null);
      return;
    }
    const session: BuiltInWalletSigningSession = {
      addresses,
      wrapNativeEth: async (args) => {
        if (!liveTradingAllowedRef.current) {
          throw new Error('Live-trading gate is closed. Open the Owner Live-Trading Switch first.');
        }
        const phrase = unlockedMnemonicRef.current;
        if (!phrase) throw new Error('Wallet is locked.');
        return wrapNativeEth({ mnemonic: phrase, ...args });
      },
      wrapErc20Agw: async (args) => {
        if (!liveTradingAllowedRef.current) {
          throw new Error('Live-trading gate is closed. Open the Owner Live-Trading Switch first.');
        }
        const phrase = unlockedMnemonicRef.current;
        if (!phrase) throw new Error('Wallet is locked.');
        return wrapErc20Agw({ mnemonic: phrase, ...args });
      },
      unwrapAgw: async (args) => {
        if (!liveTradingAllowedRef.current) {
          throw new Error('Live-trading gate is closed. Open the Owner Live-Trading Switch first.');
        }
        const phrase = unlockedMnemonicRef.current;
        if (!phrase) throw new Error('Wallet is locked.');
        return unwrapAgw({ mnemonic: phrase, ...args });
      },
      sendForCashOut: async ({ asset, toAddress, amount }) => {
        if (!liveTradingAllowedRef.current) {
          throw new Error('Live-trading gate is closed. Open the Owner Live-Trading Switch first.');
        }
        const phrase = unlockedMnemonicRef.current;
        if (!phrase) throw new Error('Wallet is locked.');
        if (!Number.isFinite(amount) || amount <= 0) {
          throw new Error('Cash-out amount must be greater than zero.');
        }
        const dest = toAddress.trim();
        if (!dest) throw new Error('Destination Kraken deposit address is missing.');

        if (asset === 'BTC') {
          const btcStr = amount.toFixed(8).replace(/\.?0+$/, '');
          const amountSats = Number(parseUnits(btcStr, 8));
          const feeRate = await fetchBitcoinFeeRate().catch(() => 5);
          return sendBitcoin({
            mnemonic: phrase,
            toAddress: dest,
            amountSats,
            feeRateSatVb: feeRate,
          });
        }
        if (asset === 'ETH') {
          const ethStr = amount.toFixed(18).replace(/\.?0+$/, '');
          return sendEth({
            mnemonic: phrase,
            rpcUrl: DEFAULT_RPCS.ethereum,
            toAddress: dest,
            amountEth: ethStr,
          });
        }
        if (asset === 'SOL') {
          return sendSol({
            mnemonic: phrase,
            rpcUrl: DEFAULT_RPCS.solana,
            toAddress: dest,
            amountSol: amount,
          });
        }
        if (asset === 'DOT') {
          const dotStr = amount.toFixed(10).replace(/\.?0+$/, '');
          const amountPlanck = parseUnits(dotStr, 10);
          return sendDot({
            mnemonic: phrase,
            wsUrl: DEFAULT_RPCS.polkadotWs,
            toAddress: dest,
            amountPlanck,
          });
        }
        const atomStr = amount.toFixed(6).replace(/\.?0+$/, '');
        const amountUatom = parseUnits(atomStr, 6).toString();
        return sendCosmos({
          mnemonic: phrase,
          rpcUrl: DEFAULT_RPCS.cosmosRpc,
          prefix: 'cosmos',
          toAddress: dest,
          amount: amountUatom,
          denom: 'uatom',
        });
      },
    };
    onSigningSessionReadyRef.current?.(session);
    return () => {
      onSigningSessionReadyRef.current?.(null);
    };
  }, [screen, hasUnlockedKey, addresses]);

  const startCreateFlow = () => {
    setErrorMsg(null);
    setPendingMnemonic(createMnemonic());
    setConfirmedSaved(false);
    setPasswordInput('');
    setConfirmPasswordInput('');
    setScreen('create');
  };

  const startImportFlow = () => {
    setErrorMsg(null);
    setImportPhrase('');
    setPasswordInput('');
    setConfirmPasswordInput('');
    setScreen('import');
  };

  const handleSaveNewWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!confirmedSaved) {
      setErrorMsg('Please confirm that you wrote all 24 recovery words down on paper.');
      return;
    }
    if (passwordInput.length < 8) {
      setErrorMsg('Choose an encryption password of at least 8 characters.');
      return;
    }
    if (passwordInput !== confirmPasswordInput) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const clean = normalizeMnemonic(pendingMnemonic);
      const derived = await deriveAllAddresses(clean);
      const encrypted = await encryptWithPassword(clean, passwordInput);
      localStorage.setItem(STORAGE_KEY, encrypted);
      setUnlockedMnemonic(clean);
      setAddresses(derived);
      setPendingMnemonic('');
      setPasswordInput('');
      setConfirmPasswordInput('');
      setConfirmedSaved(false);
      setShowPhrase(false);
      setConfirmDelete(false);
      setScreen('unlocked');
      onWalletConnected?.(derived);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create encrypted wallet.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const clean = normalizeMnemonic(importPhrase);
    if (!isValidMnemonic(clean)) {
      setErrorMsg('Invalid BIP39 recovery phrase. Enter 12 or 24 valid BIP39 words in exact order.');
      return;
    }
    if (passwordInput.length < 8) {
      setErrorMsg('Choose an encryption password of at least 8 characters.');
      return;
    }
    if (passwordInput !== confirmPasswordInput) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const derived = await deriveAllAddresses(clean);
      const encrypted = await encryptWithPassword(clean, passwordInput);
      localStorage.setItem(STORAGE_KEY, encrypted);
      setUnlockedMnemonic(clean);
      setAddresses(derived);
      setImportPhrase('');
      setPasswordInput('');
      setConfirmPasswordInput('');
      setShowPhrase(false);
      setConfirmDelete(false);
      setScreen('unlocked');
      onWalletConnected?.(derived);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to import wallet.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlockWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!unlockPassword) {
      setErrorMsg('Enter your wallet password to decrypt your vault.');
      return;
    }
    setBusy(true);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        setScreen('none');
        return;
      }
      const clean = normalizeMnemonic(await decryptWithPassword(raw, unlockPassword));
      const derived = await deriveAllAddresses(clean);
      setUnlockedMnemonic(clean);
      setAddresses(derived);
      setUnlockPassword('');
      setShowPhrase(false);
      setConfirmDelete(false);
      setScreen('unlocked');
      onWalletConnected?.(derived);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to unlock wallet.');
    } finally {
      setBusy(false);
    }
  };

  const handleLockWallet = () => {
    setUnlockedMnemonic('');
    setAddresses(null);
    setShowPhrase(false);
    setQrTarget(null);
    setUnlockPassword('');
    setConfirmDelete(false);
    setPendingSend(null);
    setSendError(null);
    setSendTxResult(null);
    setErrorMsg(null);
    setScreen(hasStoredWallet() ? 'locked' : 'none');
    onSigningSessionReady?.(null);
    onWalletDisconnected?.();
  };

  const handleDeleteWallet = () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    localStorage.removeItem(STORAGE_KEY);
    setUnlockedMnemonic('');
    setPendingMnemonic('');
    setImportPhrase('');
    setUnlockPassword('');
    setPasswordInput('');
    setConfirmPasswordInput('');
    setAddresses(null);
    setQrTarget(null);
    setShowPhrase(false);
    setConfirmDelete(false);
    setPendingSend(null);
    setSendError(null);
    setSendTxResult(null);
    setErrorMsg(null);
    setScreen('none');
    onSigningSessionReady?.(null);
    onWalletDisconnected?.();
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedChain(key);
      setTimeout(() => setCopiedChain((cur) => (cur === key ? null : cur)), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const resolvedSendEndpoint = (() => {
    if (sendChain === 'ethereum') {
      if (evmRpcPreset === 'mainnet') return DEFAULT_RPCS.ethereum;
      if (evmRpcPreset === 'sepolia') return DEFAULT_RPCS.sepolia;
      return customRpcInput.trim();
    }
    if (sendChain === 'bitcoin') return DEFAULT_RPCS.bitcoinApi;
    if (sendChain === 'solana') return customRpcInput.trim() || DEFAULT_RPCS.solana;
    if (sendChain === 'polkadot') return customRpcInput.trim() || DEFAULT_RPCS.polkadotWs;
    if (sendChain === 'cosmos') return customRpcInput.trim() || DEFAULT_RPCS.cosmosRpc;
    return customRpcInput.trim() || 'http://localhost:26657';
  })();

  const handleReviewSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addresses || !unlockedMnemonic) return;
    setSendError(null);
    setSendTxResult(null);
    setPendingSend(null);

    const dest = sendTo.trim();
    const amtStr = sendAmount.trim();
    const numAmt = Number(amtStr);

    if (!dest) {
      setSendError('Enter a destination address.');
      return;
    }
    if (!amtStr || !Number.isFinite(numAmt) || numAmt <= 0) {
      setSendError('Enter a valid positive amount.');
      return;
    }

    setPreparingSend(true);
    try {
      if (sendChain === 'ethereum') {
        if (!isAddress(dest)) throw new Error('Enter a valid 0x Ethereum destination address.');
        if (!resolvedSendEndpoint) throw new Error('Enter an EVM RPC URL.');
        const rpcUrl = resolvedSendEndpoint;
        let feeEstimate = '~0.000315 ETH (21,000 gas est.)';
        try {
          const provider = new JsonRpcProvider(rpcUrl);
          const feeData = await provider.getFeeData();
          const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice ?? 15_000_000_000n;
          feeEstimate = `~${Number(formatEther(21_000n * gasPrice)).toFixed(6)} ETH (21,000 gas)`;
        } catch {
          // Use conservative fallback fee string when offline/unreachable
        }
        setPendingSend({
          chain: 'ethereum',
          chainLabel: rpcUrl.includes('sepolia') ? 'Ethereum Sepolia (ETH)' : 'Ethereum / EVM (ETH)',
          fromAddress: addresses.ethereum.address,
          toAddress: dest,
          amountDisplay: `${amtStr} ETH`,
          endpointDisplay: rpcUrl,
          estimatedFeeDisplay: feeEstimate,
          execute: () => {
            const phrase = unlockedMnemonicRef.current;
            if (!phrase) throw new Error('Wallet is locked.');
            return sendEth({ mnemonic: phrase, rpcUrl, toAddress: dest, amountEth: amtStr });
          },
        });
      } else if (sendChain === 'bitcoin') {
        if (!/^(bc1[ac-hj-np-z02-9]{25,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(dest)) {
          throw new Error('Enter a valid Bitcoin mainnet address (bc1q..., 1..., or 3...).');
        }
        const amountSatsBig = parseUnits(amtStr, 8);
        const amountSats = Number(amountSatsBig);
        if (!Number.isSafeInteger(amountSats) || amountSats <= 0) {
          throw new Error('Enter a valid BTC amount (up to 8 decimals).');
        }
        const feeRate = await fetchBitcoinFeeRate().catch(() => 5);
        const estSats = Math.ceil((11 + 68 + 2 * 31) * feeRate);
        setPendingSend({
          chain: 'bitcoin',
          chainLabel: 'Bitcoin Mainnet (BTC)',
          fromAddress: addresses.bitcoin.address,
          toAddress: dest,
          amountDisplay: `${amtStr} BTC (${amountSats.toLocaleString('en-US')} sats)`,
          endpointDisplay: DEFAULT_RPCS.bitcoinApi,
          estimatedFeeDisplay: `~${estSats} sats (~${feeRate} sat/vB, 1 input)`,
          execute: () => {
            const phrase = unlockedMnemonicRef.current;
            if (!phrase) throw new Error('Wallet is locked.');
            return sendBitcoin({
              mnemonic: phrase,
              toAddress: dest,
              amountSats,
              feeRateSatVb: feeRate,
            });
          },
        });
      } else if (sendChain === 'solana') {
        const rpcUrl = resolvedSendEndpoint || DEFAULT_RPCS.solana;
        setPendingSend({
          chain: 'solana',
          chainLabel: 'Solana (SOL)',
          fromAddress: addresses.solana.address,
          toAddress: dest,
          amountDisplay: `${amtStr} SOL`,
          endpointDisplay: rpcUrl,
          estimatedFeeDisplay: '~0.000005 SOL (5,000 lamports base fee)',
          execute: () => {
            const phrase = unlockedMnemonicRef.current;
            if (!phrase) throw new Error('Wallet is locked.');
            return sendSol({ mnemonic: phrase, rpcUrl, toAddress: dest, amountSol: numAmt });
          },
        });
      } else if (sendChain === 'polkadot') {
        const wsUrl = resolvedSendEndpoint || DEFAULT_RPCS.polkadotWs;
        const amountPlanck = parseUnits(amtStr, 10);
        if (amountPlanck <= 0n) throw new Error('Enter a valid DOT amount.');
        setPendingSend({
          chain: 'polkadot',
          chainLabel: 'Polkadot (DOT)',
          fromAddress: addresses.polkadot.address,
          toAddress: dest,
          amountDisplay: `${amtStr} DOT (${amountPlanck.toString()} planck)`,
          endpointDisplay: wsUrl,
          estimatedFeeDisplay: '~0.015 DOT (weight + length fee est.)',
          execute: () => {
            const phrase = unlockedMnemonicRef.current;
            if (!phrase) throw new Error('Wallet is locked.');
            return sendDot({ mnemonic: phrase, wsUrl, toAddress: dest, amountPlanck });
          },
        });
      } else if (sendChain === 'cosmos') {
        if (!dest.startsWith('cosmos1')) {
          throw new Error('Cosmos Hub destination address should start with cosmos1...');
        }
        const rpcUrl = resolvedSendEndpoint || DEFAULT_RPCS.cosmosRpc;
        const amountUatom = parseUnits(amtStr, 6).toString();
        setPendingSend({
          chain: 'cosmos',
          chainLabel: 'Cosmos Hub (ATOM)',
          fromAddress: addresses.cosmos.address,
          toAddress: dest,
          amountDisplay: `${amtStr} ATOM (${amountUatom} uatom)`,
          endpointDisplay: rpcUrl,
          estimatedFeeDisplay: '~0.005 ATOM (auto gas @ 0.025 uatom)',
          execute: () => {
            const phrase = unlockedMnemonicRef.current;
            if (!phrase) throw new Error('Wallet is locked.');
            return sendCosmos({
              mnemonic: phrase,
              rpcUrl,
              prefix: 'cosmos',
              toAddress: dest,
              amount: amountUatom,
              denom: 'uatom',
            });
          },
        });
      } else {
        if (!dest.startsWith('alpha1')) {
          throw new Error('Alpha Genesis Zone destination address should start with alpha1...');
        }
        if (!resolvedSendEndpoint) {
          throw new Error('Enter the Alpha Genesis Zone Tendermint RPC URL first.');
        }
        const rpcUrl = resolvedSendEndpoint;
        const cleanDenom = cosmosDenom.trim() || 'stake';
        const baseAmount = /^\d+$/.test(amtStr) ? amtStr : parseUnits(amtStr, 6).toString();
        setPendingSend({
          chain: 'alpha',
          chainLabel: 'Alpha Genesis Zone (ALPHA)',
          fromAddress: addresses.alpha.address,
          toAddress: dest,
          amountDisplay: `${baseAmount} ${cleanDenom}`,
          endpointDisplay: rpcUrl,
          estimatedFeeDisplay: `Auto gas @ 0.025 ${cleanDenom}`,
          execute: () => {
            const phrase = unlockedMnemonicRef.current;
            if (!phrase) throw new Error('Wallet is locked.');
            return sendCosmos({
              mnemonic: phrase,
              rpcUrl,
              prefix: 'alpha',
              toAddress: dest,
              amount: baseAmount,
              denom: cleanDenom,
            });
          },
        });
      }
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Unable to prepare transaction review.');
    } finally {
      setPreparingSend(false);
    }
  };

  const handleConfirmAndBroadcastSend = async () => {
    if (!pendingSend) return;
    if (!liveTradingAllowed) {
      setSendError('Live-trading gate is closed. Enable the Owner Live Switch first.');
      return;
    }
    if (!unlockedMnemonicRef.current) {
      setSendError('Wallet is locked.');
      return;
    }
    setBroadcastingSend(true);
    setSendError(null);
    try {
      const txHash = await pendingSend.execute();
      setSendTxResult({
        chain: pendingSend.chain,
        txHash,
        amountDisplay: pendingSend.amountDisplay,
        toAddress: pendingSend.toAddress,
      });
      setPendingSend(null);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Transaction broadcast failed.');
    } finally {
      setBroadcastingSend(false);
    }
  };

  const words = pendingMnemonic ? pendingMnemonic.split(' ') : [];

  return (
    <div className="space-y-6">
      {/* Header & Honest Security Posture */}
      <div className="glass-panel rounded-xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlphaGenesisLogo variant="icon" size={40} className="mt-0.5 shrink-0" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {genesisKeyWalletIdentity.name}
                </h2>
                <span className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                  {genesisKeyWalletIdentity.ecosystem}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-mono font-semibold ${
                    screen === 'unlocked'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                      : screen === 'locked'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                        : 'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {screen === 'unlocked'
                    ? 'Unlocked · Local Device Vault'
                    : screen === 'locked'
                      ? 'Locked · Encrypted Vault Stored'
                      : 'No Wallet Created'}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 max-w-2xl">
                One 24-word BIP39 seed phrase derives native receiving addresses on Bitcoin, Ethereum, Solana, Polkadot, Cosmos Hub, and Alpha Genesis Zone.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span>Chain: {alphaGenesisNetworkConfig.chainId}</span>
                <span>Native: {alphaGenesisNetworkConfig.nativeAsset.symbol} ({alphaGenesisNetworkConfig.nativeAsset.decimals}d)</span>
                <span>
                  Wrapped:{' '}
                  {alphaGenesisNetworkConfig.wrappedAssets
                    .map((w) => `${w.symbol} [${w.underlying.join(', ')}]`)
                    .join(' · ')}
                </span>
              </div>
            </div>
          </div>

          {screen === 'unlocked' && (
            <button
              type="button"
              onClick={handleLockWallet}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5" />
              Lock Wallet
            </button>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="glass-subpanel rounded-lg px-3.5 py-2.5 flex items-start gap-2.5 text-slate-700 dark:text-slate-300">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <strong>Device-only encryption:</strong> Your seed phrase never leaves this browser, is never sent to any server, and is stored encrypted with PBKDF2 + AES-256-GCM.
            </div>
          </div>
          <div className="glass-subpanel rounded-lg px-3.5 py-2.5 flex items-start gap-2.5 text-slate-700 dark:text-slate-300">
            <KeyRound className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            <div>
              <strong>Built-in 6-chain signing:</strong> Private keys remain in memory only while unlocked. Live sends require the Live-Trading Gate to be open and explicit fee/destination confirmation.
            </div>
          </div>
        </div>
      </div>

      {/* Screen: Loading */}
      {screen === 'loading' && (
        <div className="glass-panel rounded-xl p-8 text-center text-xs text-slate-500 dark:text-slate-400">
          Checking local encrypted wallet vault...
        </div>
      )}

      {/* Screen: No Wallet Yet */}
      {screen === 'none' && (
        <div className="glass-panel rounded-xl p-6 space-y-5">
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-950 dark:text-rose-200 flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-sm">Important Custody Warning — Read Before Creating</div>
              <p className="leading-relaxed">
                If you lose your <strong>24 recovery words</strong> AND your <strong>wallet password</strong>, your funds are gone forever. There is no password reset, no recovery email, and no support desk that can recover them. Only you hold the keys on this device.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={startCreateFlow}
              className="flex flex-col items-start gap-2 rounded-xl border border-sky-500/40 bg-sky-600/10 p-5 text-left hover:bg-sky-600/15 transition-colors"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-sky-700 dark:text-sky-300">
                <Plus className="h-4 w-4" />
                Create New 24-Word Wallet
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Generate a fresh 256-bit BIP39 recovery phrase locally, encrypt it with your password, and derive addresses on all 6 chains.
              </p>
            </button>

            <button
              type="button"
              onClick={startImportFlow}
              className="flex flex-col items-start gap-2 rounded-xl border border-slate-300/80 bg-white/60 p-5 text-left hover:bg-slate-100/80 dark:border-slate-700 dark:bg-slate-900/60 dark:hover:bg-slate-800/80 transition-colors"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                <KeyRound className="h-4 w-4 text-slate-600 dark:text-slate-300" />
                Import Existing Recovery Phrase
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Restore an existing 12-word or 24-word BIP39 seed phrase into this browser&apos;s encrypted vault.
              </p>
            </button>
          </div>
        </div>
      )}

      {/* Screen: Create New 24-Word Wallet */}
      {screen === 'create' && (
        <form onSubmit={(e) => void handleSaveNewWallet(e)} className="glass-panel rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-3 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Step 1: Write Down Your 24 Recovery Words on Paper
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Store them offline in exact numbered order. Never screenshot, upload, or paste into chat.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setScreen('none')}
              className="text-xs font-medium text-slate-600 hover:underline dark:text-slate-400"
            >
              Back
            </button>
          </div>

          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-950 dark:text-rose-200">
            <strong>Permanent loss warning:</strong> If you lose these 24 words AND your password, nobody can recover your wallet or funds.
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
            {words.map((word, idx) => (
              <div
                key={`${idx}-${word}`}
                className="glass-subpanel flex items-center gap-2 rounded-lg px-3 py-2 font-mono text-xs"
              >
                <span className="text-[11px] text-slate-400 w-5 text-right select-none">
                  {idx + 1}.
                </span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{word}</span>
              </div>
            ))}
          </div>

          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200/80 bg-slate-50/80 p-3 text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmedSaved}
              onChange={(e) => setConfirmedSaved(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
            />
            <span>
              I wrote all 24 words down on paper and understand that if I lose both the phrase and my password, my funds cannot be recovered.
            </span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Vault Password (min 8 characters)
              </label>
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                autoComplete="new-password"
                placeholder="Choose a strong password"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Confirm Password
              </label>
              <input
                type="password"
                value={confirmPasswordInput}
                onChange={(e) => setConfirmPasswordInput(e.target.value)}
                autoComplete="new-password"
                placeholder="Re-enter password"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {errorMsg && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{errorMsg}</p>
          )}

          <button
            type="submit"
            disabled={busy || !confirmedSaved}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-45"
          >
            <Lock className="h-3.5 w-3.5" />
            {busy ? 'Encrypting & Deriving Addresses...' : `Encrypt & Unlock ${genesisKeyWalletIdentity.name}`}
          </button>
        </form>
      )}

      {/* Screen: Import Recovery Phrase */}
      {screen === 'import' && (
        <form onSubmit={(e) => void handleImportWallet(e)} className="glass-panel rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-3 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Import Existing BIP39 Recovery Phrase
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Processed locally in your browser only — never transmitted to any server.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setScreen('none')}
              className="text-xs font-medium text-slate-600 hover:underline dark:text-slate-400"
            >
              Back
            </button>
          </div>

          <div className="text-xs">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              24-Word (or 12-Word) Recovery Phrase
            </label>
            <textarea
              rows={3}
              value={importPhrase}
              onChange={(e) => setImportPhrase(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="Enter all 24 words separated by spaces..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Vault Password (min 8 characters)
              </label>
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                autoComplete="new-password"
                placeholder="Choose a strong password"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Confirm Password
              </label>
              <input
                type="password"
                value={confirmPasswordInput}
                onChange={(e) => setConfirmPasswordInput(e.target.value)}
                autoComplete="new-password"
                placeholder="Re-enter password"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {errorMsg && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{errorMsg}</p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-45"
          >
            <Unlock className="h-3.5 w-3.5" />
            {busy ? 'Encrypting & Importing...' : 'Import & Unlock Wallet'}
          </button>
        </form>
      )}

      {/* Screen: Locked Vault */}
      {screen === 'locked' && (
        <form onSubmit={(e) => void handleUnlockWallet(e)} className="glass-panel rounded-xl p-6 space-y-5 max-w-xl">
          <div className="flex items-center gap-2.5">
            <Lock className="h-5 w-5 text-amber-600 dark:text-amber-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Unlock Your Encrypted {genesisKeyWalletIdentity.name}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Enter your password to decrypt your local vault and connect your 6 native chain addresses.
              </p>
            </div>
          </div>

          <div className="text-xs">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Wallet Password
            </label>
            <input
              type="password"
              value={unlockPassword}
              onChange={(e) => setUnlockPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="Enter password"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {errorMsg && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{errorMsg}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-45"
            >
              <Unlock className="h-3.5 w-3.5" />
              {busy ? 'Decrypting...' : 'Unlock Wallet'}
            </button>

            <button
              type="button"
              onClick={handleDeleteWallet}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                confirmDelete
                  ? 'border-rose-500 bg-rose-600 text-white hover:bg-rose-700'
                  : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {confirmDelete ? 'Confirm Erase Stored Wallet' : 'Erase Stored Wallet'}
            </button>
          </div>
        </form>
      )}

      {/* Screen: Unlocked — 6 Native Derived Receiving Addresses */}
      {screen === 'unlocked' && addresses && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8 glass-panel rounded-xl overflow-hidden">
              <div className="border-b border-slate-200/70 px-5 py-4 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Derived Native Receiving Addresses (6 Chains)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Each chain has its own address. Sending to the wrong chain loses the money — send Bitcoin only to BTC, Ethereum to ETH, etc.
                  </p>
                </div>
                <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                  BIP39 HD Seed Active
                </span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {addressList(addresses).map((item) => {
                  const meta = CHAINS.find((c) => c.id === item.chain);
                  const isFocused = (qrTarget?.chain || 'bitcoin') === item.chain;
                  return (
                    <div
                      key={item.chain}
                      className="px-5 py-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-4"
                    >
                      <button
                        type="button"
                        onClick={() => setQrTarget(item)}
                        title={`Scan or enlarge ${item.name} QR code`}
                        aria-label={`Scan or enlarge ${item.name} QR code`}
                        className={`shrink-0 rounded-lg border bg-white p-1.5 shadow-xs transition-all hover:scale-[1.03] ${
                          isFocused
                            ? 'border-sky-500 ring-2 ring-sky-500/25'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <QRCodeSVG
                          value={item.address}
                          size={72}
                          level="M"
                          bgColor="#ffffff"
                          fgColor="#0f172a"
                        />
                      </button>

                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <TokenBadge ticker={meta?.badgeTicker || item.symbol} size={28} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {item.name} ({item.symbol})
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {item.path}
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-xs text-slate-800 dark:text-slate-200 break-all">
                            {item.address}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setQrTarget(item)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                            isFocused
                              ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                          }`}
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          Enlarge
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopy(item.chain, item.address)}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
                        >
                          {copiedChain === item.chain ? (
                            <>
                              <Check className="h-3 w-3" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Rail: Receive QR + Recovery Phrase Toggle + Vault Controls */}
            <div className="lg:col-span-4 space-y-5">
              <div className="glass-panel rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                    <QrCode className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                    <span>Receive QR</span>
                  </div>
                  <select
                    value={qrTarget?.chain || 'bitcoin'}
                    onChange={(e) => {
                      const next = addressList(addresses).find((a) => a.chain === e.target.value) || null;
                      setQrTarget(next);
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {addressList(addresses).map((a) => (
                      <option key={a.chain} value={a.chain}>
                        {a.symbol} · {a.name}
                      </option>
                    ))}
                  </select>
                </div>

                {(() => {
                  const active = qrTarget || addresses.bitcoin;
                  return (
                    <ActiveQrBox
                      addressItem={active}
                      onCopy={() => void handleCopy(`qr-${active.chain}`, active.address)}
                      copied={copiedChain === `qr-${active.chain}`}
                    />
                  );
                })()}
              </div>

              {/* Reveal / Hide Recovery Phrase + Delete Wallet */}
              <div className="glass-panel rounded-xl p-5 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    Recovery Phrase Backup
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowPhrase((v) => !v)}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {showPhrase ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {showPhrase ? 'Hide Words' : 'Reveal Words'}
                  </button>
                </div>

                {showPhrase && (
                  <div className="space-y-2">
                    <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-2.5 text-[11px] text-rose-900 dark:text-rose-200">
                      Never share these 24 words. Anyone who sees them controls all 6 chains.
                    </div>
                    <div className="rounded-lg bg-slate-100 p-3 font-mono text-[11px] text-slate-900 dark:bg-slate-950 dark:text-slate-100 break-words">
                      {unlockedMnemonic}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopy('seed', unlockedMnemonic)}
                      className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-400"
                    >
                      <Copy className="h-3 w-3" />
                      {copiedChain === 'seed' ? 'Copied Phrase' : 'Copy Recovery Phrase'}
                    </button>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Remove from browser:</span>
                  <button
                    type="button"
                    onClick={handleDeleteWallet}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                      confirmDelete
                        ? 'border-rose-500 bg-rose-600 text-white hover:bg-rose-700'
                        : 'border-rose-300/70 text-rose-700 hover:bg-rose-500/10 dark:border-rose-500/40 dark:text-rose-400'
                    }`}
                  >
                    <Trash2 className="h-3 w-3" />
                    {confirmDelete ? 'Tap Again to Delete' : 'Delete Wallet'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Built-In Multi-Chain Send & Transaction Signing (with Mandatory Confirmation & Live-Trading Gate) */}
          <div className="glass-panel rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Send className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Sign &amp; Send Transaction (Built-In Multi-Chain Signer)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No external wallet extension needed. Keys are derived in memory only at the moment you confirm.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    liveTradingAllowed
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {liveTradingAllowed ? 'Live-Trading Gate: Open' : 'Live-Trading Gate: Locked'}
                </span>
                {!liveTradingAllowed && onOpenLiveTradingSettings && (
                  <button
                    type="button"
                    onClick={onOpenLiveTradingSettings}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Open Gate Settings
                  </button>
                )}
              </div>
            </div>

            {!liveTradingAllowed && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2.5">
                <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  Sending is gated behind the app&apos;s Owner Live-Trading Switch. You can prepare and inspect fee estimates below, and enable the Owner Live Switch in Trading Bots &amp; Arb before broadcasting.
                </div>
              </div>
            )}

            <form onSubmit={(e) => void handleReviewSend(e)} className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs items-end">
              <div className="md:col-span-3">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Chain
                </label>
                <select
                  value={sendChain}
                  onChange={(e) => {
                    const nextChain = e.target.value as ChainId;
                    setSendChain(nextChain);
                    setCustomRpcInput('');
                    setPendingSend(null);
                    setSendError(null);
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {CHAINS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.symbol})
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-4">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Destination Address
                </label>
                <input
                  type="text"
                  value={sendTo}
                  onChange={(e) => {
                    setSendTo(e.target.value);
                    setPendingSend(null);
                  }}
                  placeholder={
                    sendChain === 'bitcoin'
                      ? 'bc1q...'
                      : sendChain === 'ethereum'
                        ? '0x...'
                        : sendChain === 'solana'
                          ? 'Solana Base58 address...'
                          : sendChain === 'polkadot'
                            ? '5... SS58 address'
                            : sendChain === 'cosmos'
                              ? 'cosmos1...'
                              : 'alpha1...'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Amount ({CHAINS.find((c) => c.id === sendChain)?.symbol})
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={sendAmount}
                  onChange={(e) => {
                    setSendAmount(e.target.value);
                    setPendingSend(null);
                  }}
                  placeholder="0.01"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="md:col-span-3 flex gap-2">
                <button
                  type="submit"
                  disabled={preparingSend || broadcastingSend}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-sky-600 dark:hover:bg-sky-500"
                >
                  <Send className="h-3.5 w-3.5" />
                  {preparingSend ? 'Estimating Fee...' : 'Review Transaction'}
                </button>
              </div>

              {sendChain === 'ethereum' && (
                <div className="md:col-span-12 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      EVM Network RPC
                    </label>
                    <select
                      value={evmRpcPreset}
                      onChange={(e) => {
                        setEvmRpcPreset(e.target.value as 'mainnet' | 'sepolia' | 'custom');
                        setPendingSend(null);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="sepolia">Sepolia Testnet (https://ethereum-sepolia-rpc.publicnode.com)</option>
                      <option value="mainnet">Ethereum Mainnet (https://ethereum-rpc.publicnode.com)</option>
                      <option value="custom">Custom EVM RPC URL</option>
                    </select>
                  </div>
                  {evmRpcPreset === 'custom' && (
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Custom RPC URL
                      </label>
                      <input
                        type="url"
                        value={customRpcInput}
                        onChange={(e) => setCustomRpcInput(e.target.value)}
                        placeholder="https://..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  )}
                </div>
              )}

              {sendChain !== 'ethereum' && sendChain !== 'bitcoin' && (
                <div className="md:col-span-12 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {sendChain === 'polkadot' ? 'WebSocket Endpoint Override (optional)' : 'RPC Endpoint'}
                    </label>
                    <input
                      type="text"
                      value={customRpcInput}
                      onChange={(e) => setCustomRpcInput(e.target.value)}
                      placeholder={
                        sendChain === 'solana'
                          ? DEFAULT_RPCS.solana
                          : sendChain === 'polkadot'
                            ? DEFAULT_RPCS.polkadotWs
                            : sendChain === 'cosmos'
                              ? DEFAULT_RPCS.cosmosRpc
                              : 'http://localhost:26657'
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  {sendChain === 'alpha' && (
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Zone Base Denom (alphagenesiszone)
                      </label>
                      <input
                        type="text"
                        value={cosmosDenom}
                        onChange={(e) => setCosmosDenom(e.target.value)}
                        placeholder="stake"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  )}
                  {sendChain === 'alpha' && (
                    <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-950/70">
                      <span className="text-slate-600 dark:text-slate-400">
                        Chain ID: <strong className="font-mono text-slate-900 dark:text-slate-100">alphagenesiszone</strong> · IBC Channel: <strong className="font-mono text-slate-900 dark:text-slate-100">channel-0</strong> · Prefix: <strong className="font-mono">alpha</strong>
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSendTo('alpha1y4jckz0st0n8qc6u3mgmal73fwlf69wnxm7apa')}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          Use Zone Test Addr
                        </button>
                        <button
                          type="button"
                          onClick={() => setSendTo('alpha1ygckyuzqcqzmfsaujvc8euj37jv57a3cm76xvc')}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          Use Relayer Addr
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </form>

            {pendingSend && (
              <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-4 text-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    Confirm Transaction Details Before Signing
                  </span>
                  <span className="font-mono text-[11px] text-sky-700 dark:text-sky-300">
                    {pendingSend.chainLabel}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px]">
                  <div className="rounded bg-white/80 dark:bg-slate-950/70 p-2">
                    <div className="font-sans text-slate-500 dark:text-slate-400">From</div>
                    <div className="text-slate-900 dark:text-slate-100 break-all">{pendingSend.fromAddress}</div>
                  </div>
                  <div className="rounded bg-white/80 dark:bg-slate-950/70 p-2">
                    <div className="font-sans text-slate-500 dark:text-slate-400">Destination</div>
                    <div className="text-slate-900 dark:text-slate-100 break-all">{pendingSend.toAddress}</div>
                  </div>
                  <div className="rounded bg-white/80 dark:bg-slate-950/70 p-2">
                    <div className="font-sans text-slate-500 dark:text-slate-400">Amount</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100">{pendingSend.amountDisplay}</div>
                  </div>
                  <div className="rounded bg-white/80 dark:bg-slate-950/70 p-2">
                    <div className="font-sans text-slate-500 dark:text-slate-400">Estimated Network Fee</div>
                    <div className="text-slate-900 dark:text-slate-100">{pendingSend.estimatedFeeDisplay}</div>
                  </div>
                </div>

                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 break-all">
                  Endpoint: {pendingSend.endpointDisplay}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={broadcastingSend}
                    onClick={() => setPendingSend(null)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={broadcastingSend || !liveTradingAllowed}
                    onClick={() => void handleConfirmAndBroadcastSend()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-45"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {broadcastingSend
                      ? 'Signing & Broadcasting...'
                      : !liveTradingAllowed
                        ? 'Live-Trading Gate Closed'
                        : 'Confirm, Sign & Send'}
                  </button>
                </div>
              </div>
            )}

            {sendError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
                {sendError}
              </div>
            )}

            {sendTxResult && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  Broadcasted {sendTxResult.amountDisplay} to {shortAddress(sendTxResult.toAddress)}
                </div>
                <div className="font-mono text-[11px] break-all">
                  Tx Hash: {sendTxResult.txHash}
                </div>
                {sendTxResult.chain === 'ethereum' && (
                  <a
                    href={`${evmRpcPreset === 'sepolia' ? 'https://sepolia.etherscan.io' : 'https://etherscan.io'}/tx/${sendTxResult.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] underline"
                  >
                    View on Etherscan
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const ActiveQrBox: React.FC<{
  addressItem: DerivedAddress;
  copied: boolean;
  onCopy: () => void;
}> = ({ addressItem, copied, onCopy }) => {
  return (
    <div className="flex flex-col items-center rounded-lg bg-slate-50 p-4 dark:bg-slate-950/70">
      <div
        role="img"
        aria-label={`${addressItem.name} receiving QR code`}
        className="rounded-lg border border-slate-200 bg-white p-2.5 shadow-xs"
      >
        <QRCodeSVG
          value={addressItem.address}
          size={176}
          level="M"
          bgColor="#ffffff"
          fgColor="#0f172a"
        />
      </div>
      <div className="mt-3 text-center font-mono text-[11px] text-slate-800 dark:text-slate-200 break-all">
        {addressItem.address}
      </div>
      <button
        type="button"
        onClick={onCopy}
        className="mt-2 inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
      >
        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        {copied ? 'Copied' : `Copy ${addressItem.symbol} Address`}
      </button>
    </div>
  );
};

export default AlphaGenesisWallet;

