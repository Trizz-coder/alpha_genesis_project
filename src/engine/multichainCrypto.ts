import { Keyring } from '@polkadot/keyring';
import { u8aToHex } from '@polkadot/util';
import { derivePath as deriveEd25519Path } from 'ed25519-hd-key';
import {
  base58Encode,
  cryptoWaitReady,
  ed25519PairFromSeed,
  ed25519Sign,
  ed25519Verify,
  ethereumEncode,
  hdEthereum,
  mnemonicGenerate,
  mnemonicToLegacySeed,
  mnemonicToMiniSecret,
  mnemonicValidate,
  secp256k1Compress,
  secp256k1PairFromSeed,
  secp256k1Sign,
  secp256k1Verify,
  sha256AsU8a,
} from '@polkadot/util-crypto';
import { sr25519PairFromSeed, sr25519Sign, sr25519Verify } from '@polkadot/util-crypto';

export type CryptoCurve = 'sr25519' | 'ed25519' | 'secp256k1';

export interface MultiChainDerivedWallet {
  mnemonic: string;
  wordCount: number;
  bitcoin: {
    address: string;
    path: string;
    publicKeyHex: string;
    network: string;
  };
  ethereum: {
    address: string;
    path: string;
    publicKeyHex: string;
    networks: string[];
  };
  substrate: {
    ss58Generic: string;
    ss58Polkadot: string;
    ss58Kusama: string;
    publicKeyHex: string;
  };
  solana: {
    address: string;
    path: string;
    publicKeyHex: string;
  };
  cosmos: {
    cosmosAddress: string;
    osmosisAddress: string;
    path: string;
    publicKeyHex: string;
  };
}

export interface CurveSignVerifyResult {
  curve: CryptoCurve;
  message: string;
  signerLabel: string;
  publicKeyHex: string;
  signatureHex: string;
  verified: boolean;
}

// Pure TypeScript RIPEMD-160 (avoids OpenSSL 3 legacy-provider errors across Node/browsers)
function rotl(x: number, n: number): number {
  return (x << n) | (x >>> (32 - n));
}

const R_ZL = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
  7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8,
  3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12,
  1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2,
  4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13,
];
const R_ZR = [
  5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12,
  6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2,
  15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13,
  8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14,
  12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11,
];
const R_SL = [
  11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8,
  7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12,
  11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5,
  11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12,
  9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6,
];
const R_SR = [
  8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6,
  9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11,
  9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5,
  15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8,
  8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11,
];
const R_HL = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e];
const R_HR = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0x00000000];

function ripemdFn(j: number, x: number, y: number, z: number): number {
  if (j < 16) return x ^ y ^ z;
  if (j < 32) return (x & y) | (~x & z);
  if (j < 48) return (x | ~y) ^ z;
  if (j < 64) return (x & z) | (y & ~z);
  return x ^ (y | ~z);
}

export function ripemd160AsU8a(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000), true);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const words = new Uint32Array(16);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      words[i] = view.getUint32(offset + i * 4, true);
    }

    let al = h0;
    let bl = h1;
    let cl = h2;
    let dl = h3;
    let el = h4;
    let ar = h0;
    let br = h1;
    let cr = h2;
    let dr = h3;
    let er = h4;

    for (let j = 0; j < 80; j++) {
      const round = Math.floor(j / 16);
      const tl = (rotl((al + ripemdFn(j, bl, cl, dl) + words[R_ZL[j]] + R_HL[round]) | 0, R_SL[j]) + el) | 0;
      al = el;
      el = dl;
      dl = rotl(cl, 10);
      cl = bl;
      bl = tl;

      const tr =
        (rotl((ar + ripemdFn(79 - j, br, cr, dr) + words[R_ZR[j]] + R_HR[round]) | 0, R_SR[j]) + er) | 0;
      ar = er;
      er = dr;
      dr = rotl(cr, 10);
      cr = br;
      br = tr;
    }

    const t = (h1 + cl + dr) | 0;
    h1 = (h2 + dl + er) | 0;
    h2 = (h3 + el + ar) | 0;
    h3 = (h4 + al + br) | 0;
    h4 = (h0 + bl + cr) | 0;
    h0 = t;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, true);
  outView.setUint32(4, h1, true);
  outView.setUint32(8, h2, true);
  outView.setUint32(12, h3, true);
  outView.setUint32(16, h4, true);
  return out;
}

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function bech32Polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) chk ^= BECH32_GEN[i];
    }
  }
  return chk;
}

function bech32HrpExpand(hrp: string): number[] {
  const ret: number[] = [];
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) >>> 5);
  ret.push(0);
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) & 31);
  return ret;
}

function convertBits(data: Uint8Array, fromBits: number, toBits: number, pad: boolean): number[] {
  let acc = 0;
  let bits = 0;
  const ret: number[] = [];
  const maxv = (1 << toBits) - 1;
  for (const value of data) {
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      ret.push((acc >>> bits) & maxv);
    }
  }
  if (pad && bits > 0) {
    ret.push((acc << (toBits - bits)) & maxv);
  }
  return ret;
}

function encodeBech32(hrp: string, data5bit: number[]): string {
  const combined = [...bech32HrpExpand(hrp), ...data5bit, 0, 0, 0, 0, 0, 0];
  const mod = bech32Polymod(combined) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...data5bit, ...checksum].map((d) => BECH32_CHARSET[d]).join('')}`;
}

function hash160(compressedPubKey: Uint8Array): Uint8Array {
  return ripemd160AsU8a(sha256AsU8a(compressedPubKey));
}

export async function deriveMultiChainAccounts(
  mnemonicInput?: string,
  wordCount: 12 | 24 = 12
): Promise<MultiChainDerivedWallet> {
  await cryptoWaitReady();

  const mnemonic =
    mnemonicInput && mnemonicInput.trim().length > 0
      ? mnemonicInput.trim().toLowerCase().replace(/\s+/g, ' ')
      : mnemonicGenerate(wordCount);

  if (!mnemonicValidate(mnemonic)) {
    throw new Error('Invalid BIP39 mnemonic checksum or word list');
  }

  const legacySeed = mnemonicToLegacySeed(mnemonic, '', false, 64);

  // 1. Bitcoin Native SegWit P2WPKH (m/84'/0'/0'/0/0)
  const btcPath = "m/84'/0'/0'/0/0";
  const btcHd = hdEthereum(legacySeed, btcPath);
  const btcPubCompressed = secp256k1Compress(btcHd.publicKey);
  const btcProgram = convertBits(hash160(btcPubCompressed), 8, 5, true);
  const btcAddress = encodeBech32('bc', [0, ...btcProgram]);

  // 2. Ethereum / EVM Chains (m/44'/60'/0'/0/0)
  const ethPath = "m/44'/60'/0'/0/0";
  const ethHd = hdEthereum(legacySeed, ethPath);
  const ethAddress = ethereumEncode(ethHd.publicKey);

  // 3. Polkadot / Substrate sr25519
  const kr42 = new Keyring({ type: 'sr25519', ss58Format: 42 });
  const kr0 = new Keyring({ type: 'sr25519', ss58Format: 0 });
  const kr2 = new Keyring({ type: 'sr25519', ss58Format: 2 });
  const sub42 = kr42.addFromUri(mnemonic);
  const sub0 = kr0.addFromUri(mnemonic);
  const sub2 = kr2.addFromUri(mnemonic);

  // 4. Solana Ed25519 (canonical SLIP-0010 m/44'/501'/0'/0' matching Phantom & AlphaGenesisMultiChainWallet)
  const seedHex = Buffer.from(legacySeed).toString('hex');
  const solDerived = deriveEd25519Path("m/44'/501'/0'/0'", seedHex);
  const solPair = ed25519PairFromSeed(new Uint8Array(solDerived.key));
  const solAddress = base58Encode(solPair.publicKey);

  // 5. Cosmos / IBC Chains (m/44'/118'/0'/0/0)
  const cosmosPath = "m/44'/118'/0'/0/0";
  const cosmosHd = hdEthereum(legacySeed, cosmosPath);
  const cosmosPubCompressed = secp256k1Compress(cosmosHd.publicKey);
  const cosmosWords = convertBits(hash160(cosmosPubCompressed), 8, 5, true);
  const cosmosAddress = encodeBech32('cosmos', cosmosWords);
  const osmosisAddress = encodeBech32('osmo', cosmosWords);

  return {
    mnemonic,
    wordCount: mnemonic.split(' ').length,
    bitcoin: {
      address: btcAddress,
      path: btcPath,
      publicKeyHex: u8aToHex(btcPubCompressed),
      network: 'Bitcoin Mainnet (Bech32 P2WPKH)',
    },
    ethereum: {
      address: ethAddress,
      path: ethPath,
      publicKeyHex: u8aToHex(ethHd.publicKey),
      networks: ['Ethereum', 'Arbitrum', 'Base', 'Optimism', 'Polygon', 'BNB Chain'],
    },
    substrate: {
      ss58Generic: sub42.address,
      ss58Polkadot: sub0.address,
      ss58Kusama: sub2.address,
      publicKeyHex: u8aToHex(sub42.publicKey),
    },
    solana: {
      address: solAddress,
      path: "m/44'/501'/0'/0'",
      publicKeyHex: u8aToHex(solPair.publicKey),
    },
    cosmos: {
      cosmosAddress,
      osmosisAddress,
      path: cosmosPath,
      publicKeyHex: u8aToHex(cosmosPubCompressed),
    },
  };
}

export async function signAndVerifyMultiCurve(params: {
  mnemonic: string;
  curve: CryptoCurve;
  message: string;
}): Promise<CurveSignVerifyResult> {
  await cryptoWaitReady();
  const cleanMnemonic = params.mnemonic.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!mnemonicValidate(cleanMnemonic)) {
    throw new Error('Invalid BIP39 mnemonic');
  }

  const msgBytes = new TextEncoder().encode(params.message);

  if (params.curve === 'sr25519') {
    const miniSecret = mnemonicToMiniSecret(cleanMnemonic);
    const pair = sr25519PairFromSeed(miniSecret);
    const sig = sr25519Sign(msgBytes, pair);
    const verified = sr25519Verify(msgBytes, sig, pair.publicKey);
    return {
      curve: 'sr25519',
      message: params.message,
      signerLabel: 'Polkadot / Substrate Parachains',
      publicKeyHex: u8aToHex(pair.publicKey),
      signatureHex: u8aToHex(sig),
      verified,
    };
  }

  if (params.curve === 'ed25519') {
    const legacySeed = mnemonicToLegacySeed(cleanMnemonic, '', false, 64);
    const seedHex = Buffer.from(legacySeed).toString('hex');
    const solDerived = deriveEd25519Path("m/44'/501'/0'/0'", seedHex);
    const pair = ed25519PairFromSeed(new Uint8Array(solDerived.key));
    const sig = ed25519Sign(msgBytes, pair);
    const verified = ed25519Verify(msgBytes, sig, pair.publicKey);
    return {
      curve: 'ed25519',
      message: params.message,
      signerLabel: 'Solana / TON / NEAR / Ed25519 (SLIP-0010)',
      publicKeyHex: u8aToHex(pair.publicKey),
      signatureHex: u8aToHex(sig),
      verified,
    };
  }

  // secp256k1 (EVM / Bitcoin / Cosmos)
  const legacySeed = mnemonicToLegacySeed(cleanMnemonic, '', false, 64);
  const ethHd = hdEthereum(legacySeed, "m/44'/60'/0'/0/0");
  const pair = secp256k1PairFromSeed(ethHd.secretKey);
  const sig = secp256k1Sign(msgBytes, pair, 'keccak');
  const verified = secp256k1Verify(msgBytes, sig, ethereumEncode(pair.publicKey), 'keccak');
  return {
    curve: 'secp256k1',
    message: params.message,
    signerLabel: 'Ethereum / Bitcoin / Cosmos ECDSA',
    publicKeyHex: u8aToHex(pair.publicKey),
    signatureHex: u8aToHex(sig),
    verified,
  };
}

export async function verifyAllSigningCurves(
  message = 'Alpha Genesis Protocol Verification'
): Promise<{
  allVerified: boolean;
  curves: Array<{ curve: CryptoCurve; verified: boolean; signerLabel: string; publicKeyPrefix: string }>;
}> {
  await cryptoWaitReady();
  const ephemeralMnemonic = mnemonicGenerate(12);
  const results = await Promise.all(
    (['sr25519', 'ed25519', 'secp256k1'] as CryptoCurve[]).map((curve) =>
      signAndVerifyMultiCurve({ mnemonic: ephemeralMnemonic, curve, message })
    )
  );
  return {
    allVerified: results.every((r) => r.verified),
    curves: results.map((r) => ({
      curve: r.curve,
      verified: r.verified,
      signerLabel: r.signerLabel,
      publicKeyPrefix: r.publicKeyHex.slice(0, 18),
    })),
  };
}
