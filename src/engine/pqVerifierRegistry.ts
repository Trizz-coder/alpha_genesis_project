import { sha3_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_256s } from '@noble/post-quantum/slh-dsa.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import {
  base64ToBytes,
  bytesToBase64,
  verifyPqEnvelope,
  type PqSignedEnvelope,
  type PqVerificationResult,
  type PqVerifierRegistry,
  type SignatureAlgorithm,
} from './pqCryptoEnvelope.ts';

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const sorted: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      sorted[k] = canonicalizeValue(v);
    }
    return sorted;
  }
  return value;
}

export function computeCanonicalSha3_256<T>(payload: T): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(payload));
  const digestBytes = sha3_256(new TextEncoder().encode(canonicalJson));
  return bytesToHex(digestBytes);
}

export interface KeyRecord {
  classicalPublicKeyHex?: string;
  pqPublicKeyBase64: string;
}

export function createPqVerifierRegistry(
  keysById: Record<string, KeyRecord>
): PqVerifierRegistry {
  return {
    async verifyClassical(
      alg: SignatureAlgorithm,
      digestHex: string,
      sigHex: string,
      keyId: string
    ): Promise<boolean> {
      try {
        const record = keysById[keyId];
        if (!record?.classicalPublicKeyHex) return false;

        const msgBytes = hexToBytes(digestHex.replace(/^0x/i, ''));
        const sigBytes = hexToBytes(sigHex.replace(/^0x/i, ''));
        const pubBytes = hexToBytes(record.classicalPublicKeyHex.replace(/^0x/i, ''));

        if (alg === 'HYBRID_ED25519_MLDSA65') {
          return ed25519.verify(sigBytes, msgBytes, pubBytes);
        }
        if (alg === 'HYBRID_ECDSA_MLDSA65') {
          return secp256k1.verify(sigBytes, msgBytes, pubBytes);
        }
        return false;
      } catch {
        return false;
      }
    },

    async verifyPostQuantum(
      alg: SignatureAlgorithm,
      digestHex: string,
      sigBase64: string,
      keyId: string
    ): Promise<boolean> {
      try {
        const record = keysById[keyId];
        if (!record?.pqPublicKeyBase64) return false;

        const msgBytes = hexToBytes(digestHex.replace(/^0x/i, ''));
        const sigBytes = base64ToBytes(sigBase64);
        const pubBytes = base64ToBytes(record.pqPublicKeyBase64);

        if (alg === 'HYBRID_ED25519_MLDSA65' || alg === 'HYBRID_ECDSA_MLDSA65') {
          return ml_dsa65.verify(sigBytes, msgBytes, pubBytes);
        }
        if (alg === 'SLH_DSA_SHA2_256S') {
          return slh_dsa_sha2_256s.verify(sigBytes, msgBytes, pubBytes);
        }
        return false;
      } catch {
        return false;
      }
    },
  };
}

export interface GeneratedPqDemoSuite<T> {
  envelope: PqSignedEnvelope<T>;
  keyRecord: KeyRecord;
  verification: PqVerificationResult;
  signDurationMs: number;
  verifyDurationMs: number;
  classicalKeyBytes: number;
  pqPublicKeyBytes: number;
  pqSignatureBytes: number;
}

export async function signAndVerifyPqEnvelopeDemo<T>(
  payload: T,
  alg: SignatureAlgorithm,
  keyId = `genesis-pq-${alg.toLowerCase()}`
): Promise<GeneratedPqDemoSuite<T>> {
  const tSign0 = Date.now();
  const digestHex = computeCanonicalSha3_256(payload);
  const msgBytes = hexToBytes(digestHex);

  let classicalPublicKeyHex: string | undefined;
  let classicalSignatureHex: string | undefined;
  let classicalKeyBytes = 0;

  if (alg === 'HYBRID_ED25519_MLDSA65') {
    const edKeys = ed25519.keygen();
    const edSig = ed25519.sign(msgBytes, edKeys.secretKey);
    classicalPublicKeyHex = bytesToHex(edKeys.publicKey);
    classicalSignatureHex = bytesToHex(edSig);
    classicalKeyBytes = edKeys.publicKey.length;
  } else if (alg === 'HYBRID_ECDSA_MLDSA65') {
    const secpKeys = secp256k1.keygen();
    const secpSig = secp256k1.sign(msgBytes, secpKeys.secretKey);
    classicalPublicKeyHex = bytesToHex(secpKeys.publicKey);
    classicalSignatureHex = bytesToHex(secpSig);
    classicalKeyBytes = secpKeys.publicKey.length;
  }

  let pqPubBytes: Uint8Array;
  let pqSigBytes: Uint8Array;
  if (alg === 'SLH_DSA_SHA2_256S') {
    const slhKeys = slh_dsa_sha2_256s.keygen();
    pqPubBytes = slhKeys.publicKey;
    pqSigBytes = slh_dsa_sha2_256s.sign(msgBytes, slhKeys.secretKey);
  } else {
    const mlKeys = ml_dsa65.keygen();
    pqPubBytes = mlKeys.publicKey;
    pqSigBytes = ml_dsa65.sign(msgBytes, mlKeys.secretKey);
  }

  const signDurationMs = Date.now() - tSign0;

  const keyRecord: KeyRecord = {
    ...(classicalPublicKeyHex ? { classicalPublicKeyHex } : {}),
    pqPublicKeyBase64: bytesToBase64(pqPubBytes),
  };

  const envelope: PqSignedEnvelope<T> = {
    version: 'pq-envelope-v1',
    alg,
    keyId,
    payloadDigestSha3_256: digestHex,
    payload,
    ...(classicalSignatureHex ? { classicalSignatureHex } : {}),
    pqSignatureBase64: bytesToBase64(pqSigBytes),
    createdAtIso: new Date().toISOString(),
  };

  const tVerify0 = Date.now();
  const registry = createPqVerifierRegistry({ [keyId]: keyRecord });
  const verification = await verifyPqEnvelope(
    envelope,
    registry,
    computeCanonicalSha3_256
  );
  const verifyDurationMs = Date.now() - tVerify0;

  return {
    envelope,
    keyRecord,
    verification,
    signDurationMs,
    verifyDurationMs,
    classicalKeyBytes,
    pqPublicKeyBytes: pqPubBytes.length,
    pqSignatureBytes: pqSigBytes.length,
  };
}
