// Alpha-Genesis-Wallet-Signing.ts
//
// Signing and sending for the Alpha Genesis built-in wallet.
// The wallet screen (AlphaGenesisMultiChainWallet.tsx) derives addresses
// and receives. This module is the other half: it signs and sends on every
// chain, plus the AGW wrap/unwrap calls and the vault reads the AGW screen
// needs. With this in place the app never needs an external browser wallet.
//
// SECURITY — READ THIS BEFORE CHANGING ANYTHING:
// - The mnemonic and every private key live in memory only. They are never
//   stored, never logged, never sent to a server, and never pasted in chat.
// - Only the unlocked Wallet screen may pass the mnemonic in, and only at
//   the moment the user taps Send / Wrap / Unwrap.
// - Every send function moves real money once real funds exist. The UI MUST
//   show a confirmation first — amount, destination, estimated fee — and
//   require an explicit tap. Never call a send function on page load, from
//   a bot, or without the app's live-trading gates being open.
// - Derivation paths below MUST match AlphaGenesisMultiChainWallet.tsx
//   exactly, or the signing keys will not match the receive addresses.
//
// WIRING (for the builder):
// - AGW Vault screen: use readBasketState() for wallet-free public RPC reads,
//   previewWrapAgw() / previewUnwrapAgw() for confirmation previews, and
//   wrapNativeEth() / wrapErc20Agw() / unwrapAgw() with the built-in wallet.
//   No external browser wallet (EIP-1193) is involved anywhere.
// - For Sepolia testing pass rpcUrl 'https://rpc.sepolia.ethpandaops.io'.

import * as bip39 from 'bip39';
import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';
import * as bitcoin from 'bitcoinjs-lib';
import { ethers } from 'ethers';
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  LAMPORTS_PER_SOL,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import { derivePath as deriveEd25519Path } from 'ed25519-hd-key';
import { cryptoWaitReady, mnemonicToMiniSecret, sr25519PairFromSeed } from '@polkadot/util-crypto';
import { ApiPromise, WsProvider } from '@polkadot/api';
import { Keyring } from '@polkadot/keyring';
import type { KeyringPair } from '@polkadot/keyring/types';
import { DirectSecp256k1HdWallet } from '@cosmjs/proto-signing';
import { SigningStargateClient, GasPrice } from '@cosmjs/stargate';
import { stringToPath } from '@cosmjs/crypto';

const bip32 = BIP32Factory(ecc);

export const DEFAULT_RPCS = {
  ethereum: 'https://ethereum-rpc.publicnode.com',
  ethereumFallback: 'https://1rpc.io/eth',
  sepolia: 'https://ethereum-sepolia-rpc.publicnode.com',
  sepoliaFallback: 'https://rpc.sepolia.org',
  solana: 'https://solana-rpc.publicnode.com',
  solanaFallback: 'https://api.mainnet-beta.solana.com',
  polkadotWs: 'wss://rpc.polkadot.io',
  cosmosRpc: 'https://cosmos-rpc.publicnode.com',
  bitcoinApi: 'https://mempool.space/api',
} as const;

function cleanMnemonic(mnemonic: string): string {
  const clean = mnemonic.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!bip39.validateMnemonic(clean)) {
    throw new Error('That recovery phrase is not valid. Check the words and their order.');
  }
  return clean;
}

// ---------------------------------------------------------------------------
// Key derivation — same paths as the Wallet screen, keys in memory only
// ---------------------------------------------------------------------------

function evmChild(mnemonic: string) {
  const seed = bip39.mnemonicToSeedSync(cleanMnemonic(mnemonic));
  const child = bip32.fromSeed(seed).derivePath("m/44'/60'/0'/0/0");
  if (!child.privateKey) throw new Error('Ethereum derivation failed: no private key');
  return child;
}

function bitcoinChild(mnemonic: string) {
  const seed = bip39.mnemonicToSeedSync(cleanMnemonic(mnemonic));
  const child = bip32.fromSeed(seed).derivePath("m/84'/0'/0'/0/0");
  if (!child.privateKey || !child.publicKey) throw new Error('Bitcoin derivation failed');
  const { address } = bitcoin.payments.p2wpkh({
    pubkey: Buffer.from(child.publicKey),
    network: bitcoin.networks.bitcoin,
  });
  if (!address) throw new Error('Bitcoin derivation failed: no address');
  return { child, address };
}

async function solanaKeypair(mnemonic: string): Promise<Keypair> {
  const seed = bip39.mnemonicToSeedSync(cleanMnemonic(mnemonic));
  const derived = deriveEd25519Path("m/44'/501'/0'/0'", seed.toString('hex'));
  return Keypair.fromSeed(new Uint8Array(derived.key));
}

/** The Solana keypair (in memory only). */
export const getSolanaKeypair = solanaKeypair;

/** The sr25519 pair for DOT, derived exactly like the Wallet screen (ss58 42). */
export async function getPolkadotPair(mnemonic: string): Promise<KeyringPair> {
  await cryptoWaitReady();
  const miniSecret = mnemonicToMiniSecret(cleanMnemonic(mnemonic));
  const pair = sr25519PairFromSeed(miniSecret);
  const keyring = new Keyring({ type: 'sr25519', ss58Format: 42 });
  return keyring.addFromPair(pair);
}

/** The Cosmos-style signer for Cosmos Hub (prefix "cosmos") or the Alpha Zone (prefix "alpha"). */
export async function getCosmosWallet(mnemonic: string, prefix: string): Promise<DirectSecp256k1HdWallet> {
  return DirectSecp256k1HdWallet.fromMnemonic(cleanMnemonic(mnemonic), {
    prefix,
    hdPaths: [stringToPath("m/44'/118'/0'/0/0")],
  });
}

/** Addresses this module will sign for — must match the Wallet screen exactly. */
export async function getSigningAddresses(mnemonic: string): Promise<{
  bitcoin: string;
  ethereum: string;
  solana: string;
  polkadot: string;
  cosmos: string;
  alpha: string;
}> {
  const clean = cleanMnemonic(mnemonic);
  const evm = new ethers.Wallet('0x' + Buffer.from(evmChild(clean).privateKey!).toString('hex'));
  const [sol, dot, cosmosWallet, alphaWallet] = await Promise.all([
    solanaKeypair(clean),
    getPolkadotPair(clean),
    getCosmosWallet(clean, 'cosmos'),
    getCosmosWallet(clean, 'alpha'),
  ]);
  const [cosmosAccount] = await cosmosWallet.getAccounts();
  const [alphaAccount] = await alphaWallet.getAccounts();
  return {
    bitcoin: bitcoinChild(clean).address,
    ethereum: evm.address,
    solana: sol.publicKey.toBase58(),
    polkadot: dot.address,
    cosmos: cosmosAccount.address,
    alpha: alphaAccount.address,
  };
}

// ---------------------------------------------------------------------------
// EVM — signer, sends, AGW wrap/unwrap, and wallet-free vault reads
// ---------------------------------------------------------------------------

export function getEvmWallet(mnemonic: string, rpcUrl: string = DEFAULT_RPCS.ethereum): ethers.Wallet {
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  return new ethers.Wallet('0x' + Buffer.from(evmChild(mnemonic).privateKey!).toString('hex'), provider);
}

/** Sends ETH. The UI must confirm amount + destination + fee before calling. */
export async function sendEth(args: {
  mnemonic: string;
  rpcUrl?: string;
  toAddress: string;
  amountEth: string;
}): Promise<string> {
  const wallet = getEvmWallet(args.mnemonic, args.rpcUrl);
  const tx = await wallet.sendTransaction({
    to: args.toAddress,
    value: ethers.parseEther(args.amountEth),
  });
  await tx.wait();
  return tx.hash;
}

const WRAPPER_ABI = [
  'function lockedBalances(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function NATIVE_COIN() view returns (address)',
  'function getAssets() view returns (address[])',
  'function assets(address) view returns (bool, bool, uint8, address, uint256)',
  'function basketValueUsd() view returns (uint256)',
  'function navPerShare() view returns (uint256)',
  'function compositionBps(address) view returns (uint256)',
  'function priceUsd18(address) view returns (uint256)',
  'function wrapFeeBps() view returns (uint256)',
  'function unwrapFeeBps() view returns (uint256)',
  'function paused() view returns (bool)',
  'function previewWrap(address, uint256) view returns (uint256, uint256, uint256)',
  'function previewUnwrap(uint256) view returns (address[], uint256[], uint256[])',
  'function wrapNative() payable',
  'function wrapERC20(address token, uint256 amount)',
  'function unwrap(uint256 shares)',
];

const ERC20_ABI = [
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function decimals() view returns (uint8)',
];

export type BasketAssetState = {
  asset: string; // zero address = native ETH
  decimals: number;
  depositsEnabled: boolean;
  lockedWei: bigint; // smallest units of the asset
  priceUsd18: bigint; // USD per whole unit, 18-dec (0n when the feed is stale)
  compositionBps: bigint; // share of basket value, basis points
};

export type BasketState = {
  deployed: boolean;
  assets: BasketAssetState[];
  basketValueUsd18: bigint; // 0n when pricesStale
  navPerShareUsd18: bigint; // USD value of 1 AGW, 18-dec (0n when pricesStale)
  pricesStale: boolean; // a price feed is stale; balances still read fine
  totalSupplyWei: bigint;
  agwBalanceWei: bigint;
  wrapFeeBps: bigint;
  unwrapFeeBps: bigint;
  paused: boolean;
};

/**
 * Reads the AGW basket vault through a public RPC. No wallet needed — this
 * is the replacement for the browser-wallet (EIP-1193) reads on the Vault
 * screen. If nothing is deployed at the address, returns deployed: false
 * and zeros. If a price feed is stale, balances still read and pricesStale
 * is true so the screen can say prices are paused instead of erroring.
 */
export async function readBasketState(args: {
  rpcUrl: string;
  wrapperAddress: string;
  userAddress: string;
}): Promise<BasketState> {
  const provider = new ethers.JsonRpcProvider(args.rpcUrl);
  const empty: BasketState = {
    deployed: false,
    assets: [],
    basketValueUsd18: 0n,
    navPerShareUsd18: 0n,
    pricesStale: false,
    totalSupplyWei: 0n,
    agwBalanceWei: 0n,
    wrapFeeBps: 0n,
    unwrapFeeBps: 0n,
    paused: false,
  };
  const code = await provider.getCode(args.wrapperAddress);
  if (code === '0x') return empty;
  const wrapper = new ethers.Contract(args.wrapperAddress, WRAPPER_ABI, provider);
  const [assetList, totalSupplyWei, agwBalanceWei, wrapFeeBps, unwrapFeeBps, paused] =
    await Promise.all([
      wrapper.getAssets() as Promise<string[]>,
      wrapper.totalSupply() as Promise<bigint>,
      wrapper.balanceOf(args.userAddress) as Promise<bigint>,
      wrapper.wrapFeeBps() as Promise<bigint>,
      wrapper.unwrapFeeBps() as Promise<bigint>,
      wrapper.paused() as Promise<boolean>,
    ]);
  let pricesStale = false;
  let basketValueUsd18 = 0n;
  let navPerShareUsd18 = 0n;
  try {
    [basketValueUsd18, navPerShareUsd18] = await Promise.all([
      wrapper.basketValueUsd() as Promise<bigint>,
      wrapper.navPerShare() as Promise<bigint>,
    ]);
  } catch {
    pricesStale = true;
  }
  const assets: BasketAssetState[] = [];
  for (const asset of assetList) {
    const [, depositsEnabled, decimals] = (await wrapper.assets(asset)) as [boolean, boolean, bigint, string, bigint];
    const lockedWei = (await wrapper.lockedBalances(asset)) as bigint;
    let priceUsd18 = 0n;
    let compositionBps = 0n;
    try {
      priceUsd18 = (await wrapper.priceUsd18(asset)) as bigint;
      compositionBps = (await wrapper.compositionBps(asset)) as bigint;
    } catch {
      pricesStale = true;
    }
    assets.push({ asset, decimals: Number(decimals), depositsEnabled, lockedWei, priceUsd18, compositionBps });
  }
  return {
    deployed: true,
    assets,
    basketValueUsd18,
    navPerShareUsd18,
    pricesStale,
    totalSupplyWei,
    agwBalanceWei,
    wrapFeeBps,
    unwrapFeeBps,
    paused,
  };
}

/** What a wrap would mint right now: shares, the fee paid to the owner, and the USD value backing the shares. */
export async function previewWrapAgw(args: {
  rpcUrl: string;
  wrapperAddress: string;
  assetAddress: string; // zero address for native ETH
  amountWei: bigint; // smallest units of the asset
}): Promise<{ sharesMinted: bigint; feeAmount: bigint; valueUsd18: bigint }> {
  const provider = new ethers.JsonRpcProvider(args.rpcUrl);
  const wrapper = new ethers.Contract(args.wrapperAddress, WRAPPER_ABI, provider);
  const [sharesMinted, feeAmount, valueUsd18] = (await wrapper.previewWrap(
    args.assetAddress,
    args.amountWei,
  )) as [bigint, bigint, bigint];
  return { sharesMinted, feeAmount, valueUsd18 };
}

/** What an unwrap would pay right now: per-asset amounts to the holder and fees to the owner. */
export async function previewUnwrapAgw(args: {
  rpcUrl: string;
  wrapperAddress: string;
  sharesWei: bigint;
}): Promise<{ assets: string[]; amounts: bigint[]; feeAmounts: bigint[] }> {
  const provider = new ethers.JsonRpcProvider(args.rpcUrl);
  const wrapper = new ethers.Contract(args.wrapperAddress, WRAPPER_ABI, provider);
  const [assets, amounts, feeAmounts] = (await wrapper.previewUnwrap(args.sharesWei)) as [
    string[],
    bigint[],
    bigint[],
  ];
  return { assets, amounts, feeAmounts };
}

/** Wraps ETH into AGW basket shares. UI confirms first (show previewWrapAgw). */
export async function wrapNativeEth(args: {
  mnemonic: string;
  rpcUrl: string;
  wrapperAddress: string;
  amountEth: string;
}): Promise<string> {
  const wallet = getEvmWallet(args.mnemonic, args.rpcUrl);
  const wrapper = new ethers.Contract(args.wrapperAddress, WRAPPER_ABI, wallet);
  const tx = await wrapper.wrapNative({ value: ethers.parseEther(args.amountEth) });
  await tx.wait();
  return tx.hash;
}

/** Wraps an ERC-20 (e.g. WBTC) into AGW basket shares. Approves first if needed. UI confirms first. */
export async function wrapErc20Agw(args: {
  mnemonic: string;
  rpcUrl: string;
  wrapperAddress: string;
  tokenAddress: string;
  amount: string;
}): Promise<string> {
  const wallet = getEvmWallet(args.mnemonic, args.rpcUrl);
  // NonceManager tracks the nonce locally across the approve -> wrap
  // sequence; without it the wrap can reuse the approve's nonce when the
  // RPC answer is briefly cached, and the transaction is rejected.
  const signer = new ethers.NonceManager(wallet);
  const token = new ethers.Contract(args.tokenAddress, ERC20_ABI, signer);
  const decimals: number = Number(await token.decimals());
  const amount = ethers.parseUnits(args.amount, decimals);
  const allowance: bigint = await token.allowance(wallet.address, args.wrapperAddress);
  if (allowance < amount) {
    const approveTx = await token.approve(args.wrapperAddress, amount);
    await approveTx.wait();
  }
  const wrapper = new ethers.Contract(args.wrapperAddress, WRAPPER_ABI, signer);
  const tx = await wrapper.wrapERC20(args.tokenAddress, amount);
  await tx.wait();
  return tx.hash;
}

/** Burns AGW shares and takes back a pro-rata slice of every vault coin. UI confirms first (show previewUnwrapAgw). */
export async function unwrapAgw(args: {
  mnemonic: string;
  rpcUrl: string;
  wrapperAddress: string;
  amountAgw: string;
}): Promise<string> {
  const wallet = getEvmWallet(args.mnemonic, args.rpcUrl);
  const wrapper = new ethers.Contract(args.wrapperAddress, WRAPPER_ABI, wallet);
  const tx = await wrapper.unwrap(ethers.parseUnits(args.amountAgw, 18));
  await tx.wait();
  return tx.hash;
}

// ---------------------------------------------------------------------------
// Bitcoin — UTXO fetch, PSBT build/sign, broadcast (mempool.space API)
// ---------------------------------------------------------------------------

export type BitcoinUtxo = {
  txid: string;
  vout: number;
  value: number; // sats
};

async function fetchBitcoinUtxos(address: string): Promise<BitcoinUtxo[]> {
  const res = await fetch(`${DEFAULT_RPCS.bitcoinApi}/address/${address}/utxo`);
  if (!res.ok) throw new Error(`Could not load Bitcoin UTXOs (HTTP ${res.status}).`);
  return (await res.json()) as BitcoinUtxo[];
}

export async function fetchBitcoinFeeRate(): Promise<number> {
  const res = await fetch(`${DEFAULT_RPCS.bitcoinApi}/v1/fees/recommended`);
  if (!res.ok) return 5; // conservative fallback, sat/vB
  const fees = (await res.json()) as { halfHourFee?: number };
  return fees.halfHourFee ?? 5;
}

/**
 * Builds and signs a Bitcoin transaction (native segwit) without broadcasting.
 * Returns the raw transaction hex. Split out so it can be tested offline.
 */
export function buildBitcoinTransaction(args: {
  mnemonic: string;
  utxos: BitcoinUtxo[];
  toAddress: string;
  amountSats: number;
  feeRateSatVb: number;
}): string {
  const { child, address } = bitcoinChild(args.mnemonic);
  const publicKey = Buffer.from(child.publicKey!);
  const signer = {
    publicKey,
    sign: (hash: Buffer) => Buffer.from(ecc.sign(hash, child.privateKey!)),
  };
  const ownScript = bitcoin.payments.p2wpkh({ pubkey: publicKey, network: bitcoin.networks.bitcoin }).output!;

  // Coin selection: largest first, until amount + estimated fee is covered.
  const sorted = [...args.utxos].sort((a, b) => b.value - a.value);
  const selected: BitcoinUtxo[] = [];
  let total = 0;
  let fee = 0;
  for (const utxo of sorted) {
    selected.push(utxo);
    total += utxo.value;
    // p2wpkh size estimate: ~11 vB overhead + 68 vB per input + 31 vB per output.
    fee = Math.ceil((11 + selected.length * 68 + 2 * 31) * args.feeRateSatVb);
    if (total >= args.amountSats + fee) break;
  }
  if (total < args.amountSats + fee) {
    throw new Error(
      `Not enough BTC: the wallet holds ${total} sats and this send needs ${args.amountSats + fee} sats including the network fee.`
    );
  }

  const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
  for (const utxo of selected) {
    psbt.addInput({
      hash: utxo.txid,
      index: utxo.vout,
      // bitcoinjs-lib v7 wants satoshi amounts as bigint.
      witnessUtxo: { script: ownScript, value: BigInt(utxo.value) },
    });
  }
  psbt.addOutput({ address: args.toAddress, value: BigInt(args.amountSats) });
  const change = total - args.amountSats - fee;
  if (change > 546) {
    psbt.addOutput({ address, value: BigInt(change) });
  }
  selected.forEach((_, i) => psbt.signInput(i, signer));
  psbt.finalizeAllInputs();
  return psbt.extractTransaction().toHex();
}

/** Sends BTC. The UI must confirm amount + destination + fee before calling. */
export async function sendBitcoin(args: {
  mnemonic: string;
  toAddress: string;
  amountSats: number;
  feeRateSatVb?: number;
}): Promise<string> {
  const { address } = bitcoinChild(args.mnemonic);
  const [utxos, feeRate] = await Promise.all([
    fetchBitcoinUtxos(address),
    args.feeRateSatVb !== undefined ? Promise.resolve(args.feeRateSatVb) : fetchBitcoinFeeRate(),
  ]);
  const hex = buildBitcoinTransaction({
    mnemonic: args.mnemonic,
    utxos,
    toAddress: args.toAddress,
    amountSats: args.amountSats,
    feeRateSatVb: feeRate,
  });
  const res = await fetch(`${DEFAULT_RPCS.bitcoinApi}/tx`, { method: 'POST', body: hex });
  if (!res.ok) throw new Error(`Bitcoin broadcast failed: ${await res.text()}`);
  return (await res.text()).trim();
}

// ---------------------------------------------------------------------------
// Solana
// ---------------------------------------------------------------------------

/** Sends SOL. The UI must confirm amount + destination + fee before calling. */
export async function sendSol(args: {
  mnemonic: string;
  rpcUrl?: string;
  toAddress: string;
  amountSol: number;
}): Promise<string> {
  const keypair = await solanaKeypair(args.mnemonic);
  const connection = new Connection(args.rpcUrl ?? DEFAULT_RPCS.solana, 'confirmed');
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: keypair.publicKey,
      toPubkey: new PublicKey(args.toAddress),
      lamports: Math.round(args.amountSol * LAMPORTS_PER_SOL),
    })
  );
  return sendAndConfirmTransaction(connection, tx, [keypair]);
}

// ---------------------------------------------------------------------------
// Polkadot (sr25519)
// ---------------------------------------------------------------------------

/** Sends DOT. amountPlanck is in planck (1 DOT = 10^10 planck). UI confirms first. */
export async function sendDot(args: {
  mnemonic: string;
  wsUrl?: string;
  toAddress: string;
  amountPlanck: bigint;
}): Promise<string> {
  const pair = await getPolkadotPair(args.mnemonic);
  const api = await ApiPromise.create({ provider: new WsProvider(args.wsUrl ?? DEFAULT_RPCS.polkadotWs) });
  try {
    return await new Promise<string>((resolve, reject) => {
      api.tx.balances
        .transferKeepAlive(args.toAddress, args.amountPlanck)
        .signAndSend(pair, ({ status, dispatchError, txHash }) => {
          if (dispatchError) {
            reject(new Error(`DOT transfer failed on-chain: ${dispatchError.toString()}`));
          } else if (status.isInBlock || status.isFinalized) {
            resolve(txHash.toHex());
          }
        })
        .catch(reject);
    });
  } finally {
    await api.disconnect();
  }
}

// ---------------------------------------------------------------------------
// Cosmos Hub and the Alpha Genesis Zone (same key, different prefix/RPC)
// ---------------------------------------------------------------------------

/**
 * Sends a Cosmos-style token. For Cosmos Hub: rpcUrl DEFAULT_RPCS.cosmosRpc,
 * prefix 'cosmos', denom 'uatom'. For the Alpha Zone: the zone's RPC URL,
 * prefix 'alpha', denom 'stake'. amount is in the base denom (uatom / stake).
 * The UI must confirm amount + destination + fee before calling.
 */
export async function sendCosmos(args: {
  mnemonic: string;
  rpcUrl: string;
  prefix: string;
  toAddress: string;
  amount: string;
  denom: string;
  gasPrice?: string;
}): Promise<string> {
  const wallet = await getCosmosWallet(args.mnemonic, args.prefix);
  const [account] = await wallet.getAccounts();
  const client = await SigningStargateClient.connectWithSigner(args.rpcUrl, wallet, {
    gasPrice: GasPrice.fromString(args.gasPrice ?? `0.025${args.denom}`),
  });
  const result = await client.sendTokens(
    account.address,
    args.toAddress,
    [{ denom: args.denom, amount: args.amount }],
    'auto'
  );
  if (result.code !== 0) {
    throw new Error(`Send failed on-chain: ${result.rawLog ?? 'unknown error'}`);
  }
  return result.transactionHash;
}
