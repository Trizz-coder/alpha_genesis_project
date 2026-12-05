import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Send } from 'lucide-react';
import { CONTRACT_ABI, CONTRACT_SOURCE } from '../contract/source';
import { buildCalldata, parseUnits, shortAddr } from '../engine/evmSimulator';

interface SourceAndAbiProps {
  highlightRange: { start: number; end: number } | null;
  walletAddress: string | null;
  chainId: string | null;
  onConnectWallet: () => void;
}

export const SourceAndAbi: React.FC<SourceAndAbiProps> = ({
  highlightRange,
  walletAddress,
  chainId,
  onConnectWallet,
}) => {
  const [subTab, setSubTab] = useState<'source' | 'abi' | 'onchain'>('source');
  const [copied, setCopied] = useState(false);

  // Live EIP-1193 contract caller state
  const [deployedAddress, setDeployedAddress] = useState('');
  const [liveMethod, setLiveMethod] = useState<'wrapNative' | 'wrapERC20' | 'unwrap' | 'setSupportedAsset'>('wrapNative');
  const [liveArg1, setLiveArg1] = useState('');
  const [liveArg2, setLiveArg2] = useState('0.01');
  const [liveSupportedBool, setLiveSupportedBool] = useState(true);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const lines = useMemo(() => CONTRACT_SOURCE.split('\n'), []);
  const abiText = useMemo(() => JSON.stringify(CONTRACT_ABI, null, 2), []);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadAbi = () => {
    const blob = new Blob([abiText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'AlphaGenesisWrapper.abi.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSendOnChain = async (e: React.FormEvent) => {
    e.preventDefault();
    setWalletError(null);
    setTxHash(null);

    let ethereum:
      | { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> }
      | undefined;
    try {
      ethereum = (
        window as unknown as {
          ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
        }
      ).ethereum;
    } catch {
      ethereum = undefined;
    }
    if (!ethereum || typeof ethereum.request !== 'function') {
      setWalletError('No EIP-1193 browser wallet detected. Install MetaMask or Rabby to broadcast live transactions.');
      return;
    }
    if (!walletAddress) {
      onConnectWallet();
      return;
    }
    if (!/^0x[a-fA-F0-9]{40}$/.test(deployedAddress.trim())) {
      setWalletError('Enter a valid deployed AlphaGenesisWrapper contract address (0x...).');
      return;
    }

    try {
      let data = '0x';
      let valueHex = '0x0';

      if (liveMethod === 'wrapNative') {
        const wei = parseUnits(liveArg2 || '0', 18);
        data = buildCalldata('wrapNative');
        valueHex = `0x${wei.toString(16)}`;
      } else if (liveMethod === 'wrapERC20') {
        if (!/^0x[a-fA-F0-9]{40}$/.test(liveArg1.trim())) {
          setWalletError('Enter a valid ERC-20 token address.');
          return;
        }
        const raw = BigInt(liveArg2.trim() || '0');
        data = buildCalldata('wrapERC20', [liveArg1.trim(), raw]);
      } else if (liveMethod === 'unwrap') {
        if (!/^0x[a-fA-F0-9]{40}$/.test(liveArg1.trim())) {
          setWalletError('Enter a valid asset address (use 0x000...000 for native coin).');
          return;
        }
        const raw = BigInt(liveArg2.trim() || '0');
        data = buildCalldata('unwrap', [liveArg1.trim(), raw]);
      } else if (liveMethod === 'setSupportedAsset') {
        if (!/^0x[a-fA-F0-9]{40}$/.test(liveArg1.trim())) {
          setWalletError('Enter a valid asset address.');
          return;
        }
        data = buildCalldata('setSupportedAsset', [liveArg1.trim(), liveSupportedBool]);
      }

      setSending(true);
      const hash = (await ethereum.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: walletAddress,
            to: deployedAddress.trim(),
            value: valueHex,
            data,
          },
        ],
      })) as string;
      setTxHash(hash);
    } catch (err) {
      const rawMsg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
            ? String((err as { message: unknown }).message)
            : '';
      if (rawMsg.toLowerCase().includes('metamask')) {
        setWalletError(
          'MetaMask extension could not connect inside this preview frame. Open in a standalone tab or use the built-in EVM sandbox.'
        );
      } else {
        setWalletError(rawMsg || 'Transaction rejected or failed.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setSubTab('source')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'source'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Solidity Source
          </button>
          <button
            type="button"
            onClick={() => setSubTab('abi')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'abi'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Contract ABI JSON
          </button>
          <button
            type="button"
            onClick={() => setSubTab('onchain')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'onchain'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Live Wallet Call (EIP-1193)
          </button>
        </div>

        <div className="flex items-center gap-2">
          {subTab !== 'onchain' && (
            <button
              type="button"
              onClick={() => handleCopy(subTab === 'source' ? CONTRACT_SOURCE : abiText)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : subTab === 'source' ? 'Copy Solidity' : 'Copy ABI'}
            </button>
          )}
          {subTab === 'abi' && (
            <button
              type="button"
              onClick={handleDownloadAbi}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download ABI
            </button>
          )}
        </div>
      </div>

      {subTab === 'source' && (
        <div className="rounded-lg border border-slate-200 bg-slate-950 text-slate-100 overflow-hidden dark:border-slate-800">
          <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3 text-xs text-slate-400">
            <span className="font-mono">AlphaGenesisWrapper.sol · Solidity ^0.8.20 · {lines.length} lines</span>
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

      {subTab === 'abi' && (
        <div className="rounded-lg border border-slate-200 bg-slate-950 p-5 text-slate-100 overflow-x-auto dark:border-slate-800">
          <pre className="font-mono text-xs leading-relaxed">{abiText}</pre>
        </div>
      )}

      {subTab === 'onchain' && (
        <form
          onSubmit={handleSendOnChain}
          className="rounded-lg border border-slate-200 bg-white p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Broadcast Transaction to Deployed Contract
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Uses your injected EIP-1193 browser wallet (MetaMask, Rabby, Coinbase Wallet) to sign ABI-encoded calldata on any EVM chain.
              </p>
            </div>
            {walletAddress ? (
              <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                Connected: {shortAddr(walletAddress)} {chainId ? `· Chain ${parseInt(chainId, 16)}` : ''}
              </div>
            ) : (
              <button
                type="button"
                onClick={onConnectWallet}
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap shrink-0"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Connect Browser Wallet
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Deployed AlphaGenesisWrapper Address
              </label>
              <input
                type="text"
                value={deployedAddress}
                onChange={(e) => setDeployedAddress(e.target.value)}
                placeholder="0x..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Contract Method
              </label>
              <select
                value={liveMethod}
                onChange={(e) =>
                  setLiveMethod(
                    e.target.value as 'wrapNative' | 'wrapERC20' | 'unwrap' | 'setSupportedAsset'
                  )
                }
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="wrapNative">wrapNative() payable</option>
                <option value="wrapERC20">wrapERC20(address token, uint256 amount)</option>
                <option value="unwrap">unwrap(address asset, uint256 amount)</option>
                <option value="setSupportedAsset">setSupportedAsset(address asset, bool supported)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {liveMethod !== 'wrapNative' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {liveMethod === 'wrapERC20' ? 'Token Address (address)' : 'Asset Address (address)'}
                </label>
                <input
                  type="text"
                  value={liveArg1}
                  onChange={(e) => setLiveArg1(e.target.value)}
                  placeholder="0x0000000000000000000000000000000000000000"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            )}

            {liveMethod === 'setSupportedAsset' ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Supported Flag (bool)
                </label>
                <select
                  value={String(liveSupportedBool)}
                  onChange={(e) => setLiveSupportedBool(e.target.value === 'true')}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="true">true (Enable)</option>
                  <option value="false">false (Disable)</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {liveMethod === 'wrapNative' ? 'ETH Value (ether)' : 'Raw Amount (uint256 integer)'}
                </label>
                <input
                  type="text"
                  value={liveArg2}
                  onChange={(e) => setLiveArg2(e.target.value)}
                  placeholder={liveMethod === 'wrapNative' ? '0.01' : '1000000000000000000'}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          {walletError && (
            <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
              {walletError}
            </div>
          )}

          {txHash && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
              Transaction submitted: <span className="font-mono break-all">{txHash}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={sending}
            className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Send className="h-3.5 w-3.5" />
            {sending ? 'Awaiting Wallet Signature...' : 'Send On-Chain Transaction'}
          </button>
        </form>
      )}
    </div>
  );
};
