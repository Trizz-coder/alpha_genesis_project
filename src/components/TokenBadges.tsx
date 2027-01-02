import React, { useId, useState } from 'react';
import { AlphaGenesisLogo } from './AlphaGenesisLogo';

export type AlphaTokenTicker =
  | 'AGW'
  | 'BTC'
  | 'wBTC'
  | 'ETH'
  | 'wETH'
  | 'SOL'
  | 'wSOL'
  | 'DOT'
  | 'wDOT'
  | 'ATOM'
  | 'wATOM'
  | 'USDC'
  | 'wUSDC';

export interface AlphaTokenEntry {
  ticker: AlphaTokenTicker;
  baseTicker: 'AGW' | 'BTC' | 'ETH' | 'SOL' | 'DOT' | 'ATOM' | 'USDC';
  name: string;
  chain: string;
  decimals: number;
  isWrapped: boolean;
  zoneRouteId?: number;
  primaryColor: string;
  secondaryColor: string;
}

export const ALPHA_TOKEN_REGISTRY: Record<AlphaTokenTicker, AlphaTokenEntry> = {
  AGW: {
    ticker: 'AGW',
    baseTicker: 'AGW',
    name: 'Alpha Genesis Wrapped',
    chain: 'EVM + Substrate + ILP',
    decimals: 18,
    isWrapped: true,
    zoneRouteId: 101,
    primaryColor: '#38BDF8',
    secondaryColor: '#F59E0B',
  },
  BTC: {
    ticker: 'BTC',
    baseTicker: 'BTC',
    name: 'Bitcoin',
    chain: 'Bitcoin UTXO',
    decimals: 8,
    isWrapped: false,
    primaryColor: '#F7931A',
    secondaryColor: '#D97706',
  },
  wBTC: {
    ticker: 'wBTC',
    baseTicker: 'BTC',
    name: 'Wrapped Bitcoin (Zone)',
    chain: 'Substrate Zone #101',
    decimals: 8,
    isWrapped: true,
    zoneRouteId: 101,
    primaryColor: '#F7931A',
    secondaryColor: '#38BDF8',
  },
  ETH: {
    ticker: 'ETH',
    baseTicker: 'ETH',
    name: 'Ethereum',
    chain: 'Ethereum EVM',
    decimals: 18,
    isWrapped: false,
    primaryColor: '#627EEA',
    secondaryColor: '#818CF8',
  },
  wETH: {
    ticker: 'wETH',
    baseTicker: 'ETH',
    name: 'Wrapped Ether (Zone)',
    chain: 'Substrate Zone #102',
    decimals: 18,
    isWrapped: true,
    zoneRouteId: 102,
    primaryColor: '#627EEA',
    secondaryColor: '#38BDF8',
  },
  SOL: {
    ticker: 'SOL',
    baseTicker: 'SOL',
    name: 'Solana',
    chain: 'Solana SVM',
    decimals: 9,
    isWrapped: false,
    primaryColor: '#14F195',
    secondaryColor: '#9945FF',
  },
  wSOL: {
    ticker: 'wSOL',
    baseTicker: 'SOL',
    name: 'Wrapped Solana (Zone)',
    chain: 'Substrate Zone #103',
    decimals: 9,
    isWrapped: true,
    zoneRouteId: 103,
    primaryColor: '#14F195',
    secondaryColor: '#38BDF8',
  },
  DOT: {
    ticker: 'DOT',
    baseTicker: 'DOT',
    name: 'Polkadot',
    chain: 'Substrate Relay',
    decimals: 10,
    isWrapped: false,
    primaryColor: '#E6007A',
    secondaryColor: '#F43F5E',
  },
  wDOT: {
    ticker: 'wDOT',
    baseTicker: 'DOT',
    name: 'Wrapped Polkadot (Zone)',
    chain: 'Substrate Zone #104',
    decimals: 10,
    isWrapped: true,
    zoneRouteId: 104,
    primaryColor: '#E6007A',
    secondaryColor: '#38BDF8',
  },
  ATOM: {
    ticker: 'ATOM',
    baseTicker: 'ATOM',
    name: 'Cosmos Hub',
    chain: 'Cosmos IBC',
    decimals: 6,
    isWrapped: false,
    primaryColor: '#6F7390',
    secondaryColor: '#818CF8',
  },
  wATOM: {
    ticker: 'wATOM',
    baseTicker: 'ATOM',
    name: 'Wrapped Cosmos (Zone)',
    chain: 'Substrate Zone #105',
    decimals: 6,
    isWrapped: true,
    zoneRouteId: 105,
    primaryColor: '#6F7390',
    secondaryColor: '#38BDF8',
  },
  USDC: {
    ticker: 'USDC',
    baseTicker: 'USDC',
    name: 'USD Coin',
    chain: 'Multi-Chain Circle',
    decimals: 6,
    isWrapped: false,
    primaryColor: '#2775CA',
    secondaryColor: '#38BDF8',
  },
  wUSDC: {
    ticker: 'wUSDC',
    baseTicker: 'USDC',
    name: 'Wrapped USDC (Zone)',
    chain: 'Substrate Zone #106',
    decimals: 6,
    isWrapped: true,
    zoneRouteId: 106,
    primaryColor: '#2775CA',
    secondaryColor: '#38BDF8',
  },
};

const AGW_COIN_ICON_SRC = '/assets/agw-logo.png';
const AGETH_ICON_SRC = '/assets/ethereum-logo.png';
const AGBTC_ICON_SRC = '/assets/bitcoin-logo.png';

interface TokenBadgeProps {
  ticker: string;
  size?: number;
  className?: string;
}

export const TokenBadge: React.FC<TokenBadgeProps> = ({
  ticker,
  size = 24,
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const [agwImgErr, setAgwImgErr] = useState(false);
  const [ethImgErr, setEthImgErr] = useState(false);
  const [btcImgErr, setBtcImgErr] = useState(false);
  const entry = ALPHA_TOKEN_REGISTRY[ticker as AlphaTokenTicker];
  const base = entry?.baseTicker || (ticker.replace(/^w/i, '').toUpperCase() as AlphaTokenEntry['baseTicker']);
  const isWrapped = entry ? entry.isWrapped : ticker.startsWith('w') || ticker === 'AGW';

  if (ticker === 'AGW') {
    if (!agwImgErr) {
      return (
        <div
          className={`inline-flex items-center justify-center overflow-hidden rounded-full bg-[#0B0F19] ring-1 ring-sky-400/50 shrink-0 ${className}`}
          style={{ width: size, height: size }}
        >
          <img
            src={AGW_COIN_ICON_SRC}
            alt="AGW Wrapped Token"
            referrerPolicy="no-referrer"
            onError={() => setAgwImgErr(true)}
            className="h-full w-full object-cover"
          />
        </div>
      );
    }
    return <AlphaGenesisLogo size={size} className={className} />;
  }

  if (ticker === 'AGBTC' && !btcImgErr) {
    return (
      <div
        className={`inline-flex items-center justify-center overflow-hidden rounded-full bg-[#0B0F19] ring-1 ring-amber-400/50 shrink-0 ${className}`}
        style={{ width: size, height: size }}
      >
        <img
          src={AGBTC_ICON_SRC}
          alt="AGBTC"
          referrerPolicy="no-referrer"
          onError={() => setBtcImgErr(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  if (ticker === 'AGETH' && !ethImgErr) {
    return (
      <div
        className={`inline-flex items-center justify-center overflow-hidden rounded-full bg-[#0B0F19] ring-1 ring-indigo-400/50 shrink-0 ${className}`}
        style={{ width: size, height: size }}
      >
        <img
          src={AGETH_ICON_SRC}
          alt="AGETH"
          referrerPolicy="no-referrer"
          onError={() => setEthImgErr(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  const gradId = `tok-grad-${uid}`;
  const bgId = `tok-bg-${uid}`;
  const c1 = entry?.primaryColor || '#38BDF8';
  const c2 = entry?.secondaryColor || '#818CF8';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#0B0F19" />
          <stop offset="100%" stopColor="#16213E" />
        </linearGradient>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={c1} />
          <stop offset="100%" stopColor={c2} />
        </linearGradient>
      </defs>

      <circle
        cx="32"
        cy="32"
        r="29"
        fill={`url(#${bgId})`}
        stroke={`url(#${gradId})`}
        strokeWidth="3.5"
      />

      {isWrapped && (
        <circle
          cx="32"
          cy="32"
          r="23"
          fill="none"
          stroke="#38BDF8"
          strokeWidth="1.6"
          strokeDasharray="4 3"
          opacity="0.75"
        />
      )}

      {base === 'BTC' && (
        <path
          d="M27 18v28M34 18v28M23 22h12.5a5.5 5.5 0 0 1 0 11H23h14a5.5 5.5 0 0 1 0 11H23"
          fill="none"
          stroke={c1}
          strokeWidth="3.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {base === 'ETH' && (
        <g>
          <polygon points="32,14 44,32 32,39 20,32" fill={c1} />
          <polygon points="32,42 44,35 32,50 20,35" fill={c2} />
        </g>
      )}

      {base === 'SOL' && (
        <g fill={`url(#${gradId})`}>
          <polygon points="20,20 46,20 42,25 16,25" />
          <polygon points="16,30 42,30 46,35 20,35" />
          <polygon points="20,40 46,40 42,45 16,45" />
        </g>
      )}

      {base === 'DOT' && (
        <g fill={c1}>
          <ellipse cx="32" cy="18" rx="6" ry="3.8" />
          <ellipse cx="32" cy="46" rx="6" ry="3.8" />
          <ellipse cx="19.8" cy="25" rx="3.8" ry="6" transform="rotate(-30 19.8 25)" />
          <ellipse cx="44.2" cy="39" rx="3.8" ry="6" transform="rotate(-30 44.2 39)" />
          <ellipse cx="44.2" cy="25" rx="3.8" ry="6" transform="rotate(30 44.2 25)" />
          <ellipse cx="19.8" cy="39" rx="3.8" ry="6" transform="rotate(30 19.8 39)" />
        </g>
      )}

      {base === 'ATOM' && (
        <g fill="none" stroke="#A5B4FC" strokeWidth="2.2">
          <ellipse cx="32" cy="32" rx="16" ry="6.5" transform="rotate(0 32 32)" />
          <ellipse cx="32" cy="32" rx="16" ry="6.5" transform="rotate(60 32 32)" />
          <ellipse cx="32" cy="32" rx="16" ry="6.5" transform="rotate(120 32 32)" />
          <circle cx="32" cy="32" r="3.8" fill="#E0E7FF" stroke="none" />
        </g>
      )}

      {base === 'USDC' && (
        <g>
          <path
            d="M22 20a14 14 0 0 0 0 24M42 20a14 14 0 0 1 0 24"
            fill="none"
            stroke="#38BDF8"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <path
            d="M32 19v26M36.5 25.5c0-2.2-2-3.5-4.5-3.5s-4.5 1.3-4.5 3.4c0 2.3 2.1 3 4.5 3.6 2.5.6 4.5 1.4 4.5 3.7 0 2.2-2 3.6-4.5 3.6s-4.5-1.3-4.5-3.6"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </g>
      )}

      {!['BTC', 'ETH', 'SOL', 'DOT', 'ATOM', 'USDC'].includes(base) && (
        <text
          x="32"
          y="36"
          textAnchor="middle"
          fontSize="14"
          fontWeight="700"
          fontFamily="ui-monospace, monospace"
          fill="#F8FAFC"
        >
          {ticker.slice(0, 4)}
        </text>
      )}
    </svg>
  );
};
