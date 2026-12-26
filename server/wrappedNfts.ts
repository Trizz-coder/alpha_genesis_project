// Alpha Genesis Wrapped NFTs — DEMO / TESTNET simulation only.
//
// Honesty / safety rules baked in:
//  - Minting here is simulated. No blockchain transaction is sent, no real
//    money moves, no gas is paid, and the "simulatedTxHash" returned is a
//    local SHA-256 fingerprint, NOT an on-chain transaction.
//  - The ERC-721 contract source lives in contracts/AlphaGenesisWrappedNFT.sol
//    and is NOT deployed (Sepolia deployer has ~0 test ETH; never send real
//    ETH to a testnet deployer). contractAddress stays null until Travis
//    deploys it himself and sets NFT_CONTRACT_ADDRESS in Render.
//  - Tier is derived server-side from the AGW wrap amount the user reports
//    from demo wrap activity — the client cannot just pick a tier. The wrap
//    itself is the app's simulated/demo ledger, not real reserves.
//  - Royalty is CONFIG only: 5% (500 bps, EIP-2981) to Travis / the Alpha
//    Genesis treasury. Nothing is collected until a real mainnet contract
//    exists and a marketplace honours EIP-2981. No profit, resale value, or
//    floor price is promised anywhere.
//  - Mints persist in PostgreSQL via the existing DATABASE_URL pool when
//    available; otherwise they live in server memory and every response
//    says so plainly via storage:'memory', durable:false.

import crypto from 'crypto';
import type express from 'express';
import type { Pool } from 'pg';
import { accountsDatabaseConfigured, getAlphaDbPool, sessionFromRequest } from './alphaAuth.ts';

export type NftTierId = 'bronze' | 'silver' | 'gold' | 'genesis5d';

interface NftTier {
  id: NftTierId;
  name: string;
  minWrapAgw: number;
  supplyCap: number;
  art: { core: string; ring: string; glow: string; label: string };
}

export const NFT_TIERS: NftTier[] = [
  {
    id: 'bronze',
    name: 'Bronze Wrap',
    minWrapAgw: 1,
    supplyCap: 10000,
    art: { core: '#b45309', ring: '#f59e0b', glow: 'rgba(245,158,11,0.55)', label: 'Bronze 5D coin' },
  },
  {
    id: 'silver',
    name: 'Silver Wrap',
    minWrapAgw: 10,
    supplyCap: 5000,
    art: { core: '#64748b', ring: '#e2e8f0', glow: 'rgba(226,232,240,0.55)', label: 'Silver 5D coin' },
  },
  {
    id: 'gold',
    name: 'Gold Wrap',
    minWrapAgw: 100,
    supplyCap: 1000,
    art: { core: '#a16207', ring: '#facc15', glow: 'rgba(250,204,21,0.65)', label: 'Gold 5D coin' },
  },
  {
    id: 'genesis5d',
    name: '5D Genesis',
    minWrapAgw: 1000,
    supplyCap: 250,
    art: { core: '#6d28d9', ring: '#22d3ee', glow: 'rgba(34,211,238,0.75)', label: '5D Genesis coin — violet core, cyan orbit ring' },
  },
];

export const NFT_ROYALTY_BPS = 500; // 5% — config only, not collected (see header)
export const NFT_COLLECTION_NAME = 'Alpha Genesis Wrapped';
export const NFT_COLLECTION_SYMBOL = 'AGWNFT';

export function tierForWrapAmount(wrapAmountAgw: number): NftTier | null {
  let match: NftTier | null = null;
  for (const tier of NFT_TIERS) {
    if (wrapAmountAgw >= tier.minWrapAgw) match = tier;
  }
  return match;
}

function envValue(name: string): string {
  return (process.env[name] || '').trim();
}

function validEvmAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

/** Royalty receiver: Travis/treasury address from Render env, or null. */
function royaltyReceiver(): string | null {
  const candidate = envValue('NFT_ROYALTY_RECEIVER') || envValue('ALPHA_TREASURY_ADDRESS');
  return validEvmAddress(candidate) ? candidate : null;
}

/** Deployed contract address from Render env, or null (not deployed). */
function contractAddress(): string | null {
  const candidate = envValue('NFT_CONTRACT_ADDRESS');
  return validEvmAddress(candidate) ? candidate : null;
}

interface NftMint {
  tokenId: number;
  tier: NftTierId;
  tierName: string;
  wrapAmountAgw: number;
  ownerLabel: string;
  walletAddress: string | null;
  artSeed: string;
  traits: { hueShift: number; orbitRings: number; facets: number; spinSeconds: number };
  simulatedTxHash: string;
  mintedAt: string;
}

const memoryMints: NftMint[] = [];
let memoryNextTokenId = 1;

function traitsFromSeed(seed: string): NftMint['traits'] {
  const h = crypto.createHash('sha256').update(seed).digest();
  return {
    hueShift: h[0] % 61 - 30,
    orbitRings: 2 + (h[1] % 4),
    facets: 5 + (h[2] % 8),
    spinSeconds: 6 + (h[3] % 10),
  };
}

function buildMint(
  tokenId: number,
  tier: NftTier,
  wrapAmountAgw: number,
  ownerLabel: string,
  walletAddress: string | null
): NftMint {
  const artSeed = crypto.randomBytes(16).toString('hex');
  const mintedAt = new Date().toISOString();
  const simulatedTxHash =
    '0x' +
    crypto
      .createHash('sha256')
      .update(`alpha-genesis-wrapped-nft-demo:${tokenId}:${tier.id}:${wrapAmountAgw}:${artSeed}:${mintedAt}`)
      .digest('hex');
  return {
    tokenId,
    tier: tier.id,
    tierName: tier.name,
    wrapAmountAgw,
    ownerLabel,
    walletAddress,
    artSeed,
    traits: traitsFromSeed(artSeed),
    simulatedTxHash,
    mintedAt,
  };
}

// --- durable store (PostgreSQL via existing DATABASE_URL) ---
let durableReady = false;
let durableRetryAt = 0;
let lastDurableErrorCode: string | null = null;

function markDurableFailure(err: unknown): void {
  durableReady = false;
  durableRetryAt = Date.now() + 30_000;
  const code = (err as { code?: unknown } | null)?.code;
  lastDurableErrorCode = typeof code === 'string' && code ? code : 'unavailable';
  // Error code only — never connection strings or secret values.
  console.error('Wrapped NFT durable store unavailable, using memory fallback. Code:', lastDurableErrorCode);
}

async function durablePool(): Promise<Pool | null> {
  if (!accountsDatabaseConfigured()) return null;
  const pool = getAlphaDbPool();
  if (!pool) return null;
  if (durableReady) return pool;
  if (Date.now() < durableRetryAt) return null;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS alpha_wrapped_nft_mints (
        token_id BIGSERIAL PRIMARY KEY,
        tier TEXT NOT NULL,
        tier_name TEXT NOT NULL,
        wrap_amount_agw NUMERIC NOT NULL,
        owner_label TEXT NOT NULL,
        owner_email TEXT,
        wallet_address TEXT,
        art_seed TEXT NOT NULL,
        traits JSONB NOT NULL,
        simulated_tx_hash TEXT NOT NULL,
        minted_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    durableReady = true;
    lastDurableErrorCode = null;
    return pool;
  } catch (err) {
    markDurableFailure(err);
    return null;
  }
}

interface StorageInfo {
  storage: 'postgres' | 'memory';
  durable: boolean;
  storageErrorCode?: string;
}

async function storageInfo(): Promise<{ info: StorageInfo; pool: Pool | null }> {
  const pool = await durablePool();
  if (pool) return { info: { storage: 'postgres', durable: true }, pool };
  return {
    info: {
      storage: 'memory',
      durable: false,
      ...(accountsDatabaseConfigured() && lastDurableErrorCode
        ? { storageErrorCode: lastDurableErrorCode }
        : {}),
    },
    pool: null,
  };
}

function storageNote(info: StorageInfo): string {
  return info.durable
    ? 'Demo mints are saved in the database and survive server restarts. They are still simulated/testnet — not on any blockchain.'
    : 'Memory only right now — demo mints reset if the server restarts. They are simulated/testnet — not on any blockchain.';
}

interface MintRow {
  token_id: string | number;
  tier: string;
  tier_name: string;
  wrap_amount_agw: string | number;
  owner_label: string;
  wallet_address: string | null;
  art_seed: string;
  traits: NftMint['traits'];
  simulated_tx_hash: string;
  minted_at: string | Date;
}

function rowToMint(row: MintRow): NftMint {
  return {
    tokenId: Number(row.token_id),
    tier: row.tier as NftTierId,
    tierName: row.tier_name,
    wrapAmountAgw: Number(row.wrap_amount_agw),
    ownerLabel: row.owner_label,
    walletAddress: row.wallet_address,
    artSeed: row.art_seed,
    traits: row.traits,
    simulatedTxHash: row.simulated_tx_hash,
    mintedAt: new Date(row.minted_at).toISOString(),
  };
}

async function tierCounts(pool: Pool | null): Promise<Record<NftTierId, number>> {
  const counts: Record<NftTierId, number> = { bronze: 0, silver: 0, gold: 0, genesis5d: 0 };
  if (pool) {
    const result = await pool.query(
      'SELECT tier, COUNT(*)::int AS n FROM alpha_wrapped_nft_mints GROUP BY tier'
    );
    for (const row of result.rows as { tier: string; n: number }[]) {
      if (row.tier in counts) counts[row.tier as NftTierId] = Number(row.n);
    }
    return counts;
  }
  for (const mint of memoryMints) counts[mint.tier] += 1;
  return counts;
}

function publicStatus(info: StorageInfo, counts: Record<NftTierId, number>) {
  const receiver = royaltyReceiver();
  const contract = contractAddress();
  return {
    ok: true,
    demo: true,
    network: 'testnet-simulation',
    collection: { name: NFT_COLLECTION_NAME, symbol: NFT_COLLECTION_SYMBOL },
    tiers: NFT_TIERS.map((tier) => ({
      id: tier.id,
      name: tier.name,
      minWrapAgw: tier.minWrapAgw,
      supplyCap: tier.supplyCap,
      minted: counts[tier.id],
      remaining: Math.max(0, tier.supplyCap - counts[tier.id]),
      art: tier.art,
    })),
    totalMinted: Object.values(counts).reduce((a, b) => a + b, 0),
    royalty: {
      bps: NFT_ROYALTY_BPS,
      pct: NFT_ROYALTY_BPS / 100,
      standard: 'EIP-2981',
      receiver,
      receiverLabel: receiver
        ? 'Travis / Alpha Genesis treasury (address set in Render)'
        : 'Travis / Alpha Genesis treasury (address not set yet — Travis sets NFT_ROYALTY_RECEIVER in Render before any mainnet deploy)',
      collected: false,
      note: 'Royalty is configuration only. Nothing is collected in this demo/testnet simulation, and nothing would be collected until a real mainnet contract exists and a marketplace honours EIP-2981.',
    },
    contract: {
      deployed: Boolean(contract),
      address: contract,
      source: 'contracts/AlphaGenesisWrappedNFT.sol',
      plannedNetwork: 'Sepolia testnet first',
      note: contract
        ? 'Contract address is configured in Render. This panel still mints simulated demo NFTs only — it never sends a blockchain transaction.'
        : 'Contract source is in the repo but NOT deployed. This panel mints simulated demo NFTs only — no blockchain transaction, no real money.',
    },
    storage: info.storage,
    durable: info.durable,
    ...(info.storageErrorCode ? { storageErrorCode: info.storageErrorCode } : {}),
    storageNote: storageNote(info),
    note: 'DEMO / TESTNET: Wrapped NFT minting is simulated from demo AGW wrap activity. No real money, no on-chain token, and no profit or resale value is promised.',
  };
}

// Simple per-IP mint rate limit so the demo gallery cannot be flooded.
const mintHits = new Map<string, number[]>();
function mintRateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (mintHits.get(ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  if (hits.length >= 30) {
    mintHits.set(ip, hits);
    return true;
  }
  hits.push(now);
  mintHits.set(ip, hits);
  return false;
}

function cleanOwnerLabel(raw: unknown): string {
  const label = String(raw || '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, 40);
  return label || 'Demo Collector';
}

export function registerWrappedNftRoutes(app: express.Express): void {
  // Public, honest status: tiers, royalty config, contract state, storage.
  app.get('/api/nfts/status', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const { info, pool } = await storageInfo();
      res.json(publicStatus(info, await tierCounts(pool)));
    } catch (err) {
      markDurableFailure(err);
      res.json(publicStatus({ storage: 'memory', durable: false }, await tierCounts(null)));
    }
  });

  // Public gallery of simulated demo mints (latest first). Owner emails are
  // never returned — only the display label the minter chose.
  app.get('/api/nfts/gallery', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const { info, pool } = await storageInfo();
      let mints: NftMint[];
      if (pool) {
        const result = await pool.query(
          `SELECT token_id, tier, tier_name, wrap_amount_agw, owner_label,
                  wallet_address, art_seed, traits, simulated_tx_hash, minted_at
             FROM alpha_wrapped_nft_mints ORDER BY token_id DESC LIMIT 60`
        );
        mints = (result.rows as MintRow[]).map(rowToMint);
      } else {
        mints = [...memoryMints].reverse().slice(0, 60);
      }
      res.json({
        ok: true,
        demo: true,
        network: 'testnet-simulation',
        storage: info.storage,
        durable: info.durable,
        storageNote: storageNote(info),
        mints,
        note: 'DEMO / TESTNET gallery — every NFT here is a simulated mint, not an on-chain token. No resale value is promised.',
      });
    } catch (err) {
      markDurableFailure(err);
      res.json({
        ok: true,
        demo: true,
        network: 'testnet-simulation',
        storage: 'memory',
        durable: false,
        storageNote: storageNote({ storage: 'memory', durable: false }),
        mints: [...memoryMints].reverse().slice(0, 60),
        note: 'DEMO / TESTNET gallery — every NFT here is a simulated mint, not an on-chain token. No resale value is promised.',
      });
    }
  });

  // Simulated mint. Tier is derived here from the reported demo AGW wrap
  // amount; no payment, gas, wallet signing, or blockchain call happens.
  app.post('/api/nfts/mint', async (req, res) => {
    const wrapAmountAgw = Number(req.body?.wrapAmountAgw);
    if (!Number.isFinite(wrapAmountAgw) || wrapAmountAgw <= 0 || wrapAmountAgw > 1_000_000) {
      res.status(400).json({
        ok: false,
        error: `Enter a demo AGW wrap amount between ${NFT_TIERS[0].minWrapAgw} and 1,000,000 AGW. Nothing was minted and no payment was taken.`,
      });
      return;
    }
    const tier = tierForWrapAmount(wrapAmountAgw);
    if (!tier) {
      res.status(400).json({
        ok: false,
        error: `Wrap at least ${NFT_TIERS[0].minWrapAgw} AGW (demo) to mint a ${NFT_TIERS[0].name} NFT. Nothing was minted.`,
      });
      return;
    }
    const walletRaw = String(req.body?.walletAddress || '').trim();
    if (walletRaw && !validEvmAddress(walletRaw)) {
      res.status(400).json({
        ok: false,
        error: 'That wallet address does not look like a 0x… Ethereum address. It is optional and only a testnet label here — nothing was minted.',
      });
      return;
    }
    const ip = String(req.ip || req.headers['x-forwarded-for'] || 'unknown');
    if (mintRateLimited(ip)) {
      res.status(429).json({
        ok: false,
        error: 'Demo mint limit reached for this hour (30). Nothing was minted and no payment was taken.',
      });
      return;
    }

    const session = sessionFromRequest(req);
    const ownerLabel = cleanOwnerLabel(req.body?.ownerLabel);
    const walletAddress = walletRaw || null;

    try {
      const { info, pool } = await storageInfo();
      const counts = await tierCounts(pool);
      if (counts[tier.id] >= tier.supplyCap) {
        res.status(409).json({
          ok: false,
          error: `The demo ${tier.name} supply cap (${tier.supplyCap}) is reached. Nothing was minted.`,
        });
        return;
      }

      let mint: NftMint;
      if (pool) {
        // Insert first with a placeholder hash, then stamp the fingerprint
        // that includes the real token id. One row, demo data only.
        const inserted = await pool.query(
          `INSERT INTO alpha_wrapped_nft_mints
             (tier, tier_name, wrap_amount_agw, owner_label, owner_email,
              wallet_address, art_seed, traits, simulated_tx_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           RETURNING token_id, minted_at`,
          [
            tier.id,
            tier.name,
            wrapAmountAgw,
            ownerLabel,
            session?.email ? session.email.toLowerCase() : null,
            walletAddress,
            'pending',
            JSON.stringify({ hueShift: 0, orbitRings: 2, facets: 5, spinSeconds: 8 }),
            'pending',
          ]
        );
        const row = inserted.rows[0] as { token_id: string | number; minted_at: string | Date };
        mint = buildMint(Number(row.token_id), tier, wrapAmountAgw, ownerLabel, walletAddress);
        mint.mintedAt = new Date(row.minted_at).toISOString();
        await pool.query(
          `UPDATE alpha_wrapped_nft_mints
              SET art_seed = $1, traits = $2, simulated_tx_hash = $3
            WHERE token_id = $4`,
          [mint.artSeed, JSON.stringify(mint.traits), mint.simulatedTxHash, mint.tokenId]
        );
      } else {
        mint = buildMint(memoryNextTokenId, tier, wrapAmountAgw, ownerLabel, walletAddress);
        memoryNextTokenId += 1;
        memoryMints.push(mint);
      }

      res.status(201).json({
        ok: true,
        demo: true,
        network: 'testnet-simulation',
        storage: info.storage,
        durable: info.durable,
        storageNote: storageNote(info),
        nft: mint,
        royalty: publicStatus(info, counts).royalty,
        note: `DEMO mint complete: ${tier.name} #${mint.tokenId} simulated from a ${wrapAmountAgw} AGW demo wrap. No blockchain transaction was sent, no real money moved, and no profit or resale value is promised.`,
      });
    } catch (err) {
      markDurableFailure(err);
      res.status(503).json({
        ok: false,
        error: 'Demo mint could not be saved right now. Nothing was minted and no payment was taken — try again in a minute.',
      });
    }
  });
}
