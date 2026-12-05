import React, { useMemo, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import {
  CREATE_WALLET_SCRIPT,
  GENERATE_MASTER_OWNER_SCRIPT,
  PALLET_METADATA_JSON,
  POLKADOT_BOOTSTRAP_SCRIPT,
  SUBSTRATE_HARDENING_PATCH,
  SUBSTRATE_PALLET_SOURCE,
} from '../contract/substrateSource';
import { SUBSTRATE_MARKETS_PALLET_SOURCE } from '../contract/substrateMarketsSource';

interface SubstrateSourceViewProps {
  highlightRange: { start: number; end: number } | null;
}

export const SubstrateSourceView: React.FC<SubstrateSourceViewProps> = ({ highlightRange }) => {
  const [subTab, setSubTab] = useState<
    'pallet' | 'markets' | 'bootstrap' | 'keygen' | 'wallet' | 'hardening' | 'metadata'
  >('pallet');
  const [copied, setCopied] = useState(false);

  const lines = useMemo(() => SUBSTRATE_PALLET_SOURCE.split('\n'), []);
  const marketsLines = useMemo(() => SUBSTRATE_MARKETS_PALLET_SOURCE.split('\n'), []);
  const bootstrapLines = useMemo(() => POLKADOT_BOOTSTRAP_SCRIPT.split('\n'), []);
  const keygenLines = useMemo(() => GENERATE_MASTER_OWNER_SCRIPT.split('\n'), []);
  const walletLines = useMemo(() => CREATE_WALLET_SCRIPT.split('\n'), []);
  const hardeningLines = useMemo(() => SUBSTRATE_HARDENING_PATCH.split('\n'), []);
  const metadataText = useMemo(() => JSON.stringify(PALLET_METADATA_JSON, null, 2), []);

  const activeText =
    subTab === 'pallet'
      ? SUBSTRATE_PALLET_SOURCE
      : subTab === 'markets'
        ? SUBSTRATE_MARKETS_PALLET_SOURCE
        : subTab === 'bootstrap'
          ? POLKADOT_BOOTSTRAP_SCRIPT
          : subTab === 'keygen'
            ? GENERATE_MASTER_OWNER_SCRIPT
            : subTab === 'wallet'
              ? CREATE_WALLET_SCRIPT
              : subTab === 'hardening'
                ? SUBSTRATE_HARDENING_PATCH
                : metadataText;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownloadMetadata = () => {
    const blob = new Blob([metadataText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pallet_alpha_genesis.metadata.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setSubTab('pallet')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'pallet'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            pallets/alpha-genesis/src/lib.rs
          </button>
          <button
            type="button"
            onClick={() => setSubTab('markets')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'markets'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            pallets/alpha-genesis-markets/src/lib.rs
          </button>
          <button
            type="button"
            onClick={() => setSubTab('bootstrap')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'bootstrap'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            @polkadot/api Bootstrap
          </button>
          <button
            type="button"
            onClick={() => setSubTab('keygen')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'keygen'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Master Owner Keygen
          </button>
          <button
            type="button"
            onClick={() => setSubTab('wallet')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'wallet'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Encrypted Keystore CLI
          </button>
          <button
            type="button"
            onClick={() => setSubTab('hardening')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'hardening'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Hardening Diffs
          </button>
          <button
            type="button"
            onClick={() => setSubTab('metadata')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'metadata'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Metadata JSON
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          {subTab === 'metadata' && (
            <button
              type="button"
              onClick={handleDownloadMetadata}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download JSON
            </button>
          )}
        </div>
      </div>

      {subTab === 'pallet' && (
        <div className="rounded-lg border border-slate-200 bg-slate-950 text-slate-100 overflow-hidden dark:border-slate-800">
          <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3 text-xs text-slate-400">
            <span className="font-mono">
              pallets/alpha-genesis/src/lib.rs · #[frame::pallet] · {lines.length} lines
            </span>
            {highlightRange && (
              <span className="text-amber-300 font-mono">
                Highlighting lines {highlightRange.start}–{highlightRange.end}
              </span>
            )}
          </div>
          <div className="overflow-x-auto py-3 font-mono text-xs leading-6">
            {lines.map((line, i) => {
              const lineNum = i + 1;
              const isHighlighted =
                highlightRange !== null &&
                lineNum >= highlightRange.start &&
                lineNum <= highlightRange.end;
              return (
                <div
                  key={lineNum}
                  className={`flex px-5 ${
                    isHighlighted ? 'bg-amber-500/15 text-amber-100' : 'hover:bg-slate-900/80'
                  }`}
                >
                  <span className="w-10 shrink-0 select-none text-right pr-4 text-slate-500 tabular-nums">
                    {lineNum}
                  </span>
                  <pre className="whitespace-pre">{line || ' '}</pre>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(subTab === 'markets' || subTab === 'bootstrap' || subTab === 'keygen' || subTab === 'wallet' || subTab === 'hardening') && (
        <div className="rounded-lg border border-slate-200 bg-slate-950 text-slate-100 overflow-hidden dark:border-slate-800">
          <div className="border-b border-slate-800 px-5 py-3 text-xs text-slate-400 font-mono">
            {subTab === 'markets'
              ? `pallets/alpha-genesis-markets/src/lib.rs · #[frame_support::pallet] · ZoneWrapped / TokenizedEquity / ILP Escrow · ${marketsLines.length} lines`
              : subTab === 'bootstrap'
                ? 'scripts/bootstrap-parachain.ts · @polkadot/api Deployment & Role Setup'
                : subTab === 'keygen'
                  ? 'scripts/generate-master-owner.ts · @polkadot/keyring sr25519 (ss58Format: 42)'
                  : subTab === 'wallet'
                    ? 'scripts/create-wallet.ts · 24-Word Mnemonic + Password-Encrypted Keystore JSON'
                    : 'Hardening Diffs · PAL-01 through PAL-04'}
          </div>
          <div className="overflow-x-auto py-3 font-mono text-xs leading-6">
            {(subTab === 'markets'
              ? marketsLines
              : subTab === 'bootstrap'
                ? bootstrapLines
                : subTab === 'keygen'
                  ? keygenLines
                  : subTab === 'wallet'
                    ? walletLines
                    : hardeningLines
            ).map((line, i) => (
              <div key={i} className="flex px-5 hover:bg-slate-900/80">
                <span className="w-10 shrink-0 select-none text-right pr-4 text-slate-500 tabular-nums">
                  {i + 1}
                </span>
                <pre className="whitespace-pre">{line || ' '}</pre>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'metadata' && (
        <div className="rounded-lg border border-slate-200 bg-slate-950 p-5 text-slate-100 overflow-x-auto dark:border-slate-800">
          <pre className="font-mono text-xs leading-relaxed">{metadataText}</pre>
        </div>
      )}
    </div>
  );
};
