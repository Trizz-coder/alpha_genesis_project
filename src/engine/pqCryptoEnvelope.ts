export type SignatureAlgorithm =
  | 'HYBRID_ED25519_MLDSA65'
  | 'HYBRID_ECDSA_MLDSA65'
  | 'SLH_DSA_SHA2_256S';

export interface PqSignedEnvelope<T> {
  version: 'pq-envelope-v1';
  alg: SignatureAlgorithm;
  keyId: string;
  payloadDigestSha3_256: string;
  payload: T;
  classicalSignatureHex?: string;
  pqSignatureBase64: string;
  createdAtIso: string;
}

export interface PqVerifierRegistry {
  verifyClassical(
    alg: SignatureAlgorithm,
    digestHex: string,
    sigHex: string,
    keyId: string
  ): Promise<boolean>;
  verifyPostQuantum(
    alg: SignatureAlgorithm,
    digestHex: string,
    sigBase64: string,
    keyId: string
  ): Promise<boolean>;
}

export interface PqVerificationResult {
  valid: boolean;
  alg: SignatureAlgorithm;
  keyId: string;
  digestMatch: boolean;
  classicalRequired: boolean;
  classicalVerified: boolean | null;
  pqVerified: boolean;
  reasons: string[];
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.trim();
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function verifyPqEnvelope<T>(
  envelope: PqSignedEnvelope<T>,
  registry: PqVerifierRegistry,
  computeDigestSha3_256: (payload: T) => string
): Promise<PqVerificationResult> {
  const reasons: string[] = [];
  const expectedDigest = computeDigestSha3_256(envelope.payload);
  const digestMatch =
    expectedDigest.toLowerCase() === envelope.payloadDigestSha3_256.toLowerCase();

  if (!digestMatch) {
    reasons.push(
      `SHA3-256 digest mismatch (computed ${expectedDigest.slice(0, 14)}..., envelope ${envelope.payloadDigestSha3_256.slice(0, 14)}...).`
    );
  }

  const classicalRequired =
    envelope.alg === 'HYBRID_ED25519_MLDSA65' || envelope.alg === 'HYBRID_ECDSA_MLDSA65';

  let classicalVerified: boolean | null = null;
  if (classicalRequired) {
    if (!envelope.classicalSignatureHex) {
      classicalVerified = false;
      reasons.push(`Missing required classical signature for ${envelope.alg}.`);
    } else {
      try {
        classicalVerified = await registry.verifyClassical(
          envelope.alg,
          envelope.payloadDigestSha3_256,
          envelope.classicalSignatureHex,
          envelope.keyId
        );
      } catch {
        classicalVerified = false;
      }
      if (!classicalVerified) {
        reasons.push(`Classical signature verification failed (${envelope.alg}).`);
      }
    }
  }

  let pqVerified = false;
  if (!envelope.pqSignatureBase64) {
    reasons.push(`Missing post-quantum signature for ${envelope.alg}.`);
  } else {
    try {
      pqVerified = await registry.verifyPostQuantum(
        envelope.alg,
        envelope.payloadDigestSha3_256,
        envelope.pqSignatureBase64,
        envelope.keyId
      );
    } catch {
      pqVerified = false;
    }
    if (!pqVerified) {
      reasons.push(`Post-quantum signature verification failed (${envelope.alg}).`);
    }
  }

  const valid =
    digestMatch &&
    pqVerified &&
    (!classicalRequired || classicalVerified === true);

  return {
    valid,
    alg: envelope.alg,
    keyId: envelope.keyId,
    digestMatch,
    classicalRequired,
    classicalVerified,
    pqVerified,
    reasons,
  };
}
