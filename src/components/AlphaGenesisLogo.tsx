import React, { useId, useState } from 'react';

interface AlphaGenesisLogoProps {
  className?: string;
  size?: number;
  variant?: 'icon' | 'full';
}

const APP_ICON_SRC = '/assets/aistudio/alpha-genesis-app-icon-512_175a0d2b.png';
const FULL_LOGO_SRC = '/assets/aistudio/alpha-genesis-logo_4c157f67.png';

export const AlphaGenesisLogo: React.FC<AlphaGenesisLogoProps> = ({
  className = '',
  size = 32,
  variant = 'icon',
}) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `ag-bg-${uid}`;
  const goldId = `ag-gold-${uid}`;
  const [imgError, setImgError] = useState(false);

  if (!imgError) {
    if (variant === 'full') {
      return (
        <div
          className={`inline-flex items-center overflow-hidden rounded-lg bg-[#0B0F19] ring-1 ring-slate-800/70 shrink-0 ${className}`}
          style={{ height: size, width: Math.round(size * 1.5) }}
        >
          <img
            src={FULL_LOGO_SRC}
            alt="Alpha Genesis"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-full w-full object-contain"
          />
        </div>
      );
    }

    return (
      <div
        className={`inline-flex items-center justify-center overflow-hidden rounded-lg bg-[#0B0F19] ring-1 ring-slate-800/70 shrink-0 ${className}`}
        style={{ width: size, height: size }}
      >
        <img
          src={APP_ICON_SRC}
          alt="Alpha Genesis Icon"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#0B0F19" />
          <stop offset="100%" stopColor="#16213E" />
        </linearGradient>
        <linearGradient id={goldId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="50%" stopColor="#818CF8" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <polygon
        points="128,12 232,72 232,184 128,244 24,184 24,72"
        fill={`url(#${bgId})`}
        stroke={`url(#${goldId})`}
        strokeWidth="8"
      />
      <circle
        cx="128"
        cy="128"
        r="72"
        fill="none"
        stroke="#38BDF8"
        strokeWidth="3"
        strokeDasharray="12 6"
        opacity="0.6"
      />
      <path
        d="M128 56 L178 184 L154 184 L143 154 L113 154 L102 184 L78 184 Z M128 96 L119 132 L137 132 Z"
        fill={`url(#${goldId})`}
      />
    </svg>
  );
};
