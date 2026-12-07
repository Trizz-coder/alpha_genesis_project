import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pause,
  Play,
  Shield,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import {
  DOMAIN_LABELS,
  DomainId,
  ParachainAssetMeta,
  SubstrateAccount,
  SubstrateState,
  parseSubstrateAmount,
  shortSs58,
} from '../engine/substrateSimulator';
import { GenesisVaultManagerPanel } from './GenesisVaultManagerPanel';
import { fetchJson } from '../services/fetchJson';

interface MasterOwnerCredentials {
  name: string;
  address: string;
  mnemonic: string;
}

interface EncryptedWalletResult {
  name: string;
  address: string;
  mnemonic: string;
  keystoreJson: Record<string, unknown>;
}

interface ImportedWalletResult {
  name: string;
  address: string;
  publicKeyHex: string;
  wordCount: number;
  keystoreJson: Record<string, unknown> | null;
}

interface SubstrateAdminProps {
  state: SubstrateState;
  onSwitchOrigin: (ss58: string) => void;
  onAddAccount: (account: SubstrateAccount) => void;
  onRegisterAndProposeMasterOwner: (account: SubstrateAccount) => void;
  onProposeAdmin: (newOwner: string) => void;
  onAcceptAdmin: () => void;
  onSetRoles: (operator: string | null, guardian: string | null) => void;
  onRegisterAsset: (assetId: number, maxSupplyCap: bigint, epochMintLimit: bigint) => void;
  onAddKnownAsset: (meta: ParachainAssetMeta) => void;
  onConfigureRoute: (
    routeId: number,
    destinationDomain: DomainId,
    feeBps: number,
    maxFlow: bigint,
    active: boolean
  ) => void;
  onSetPause: (assetId: number | null, paused: boolean) => void;
  onResetGenesisAndBootstrap: () => void;
}

export const SubstrateAdmin: React.FC<SubstrateAdminProps> = ({
  state,
  onSwitchOrigin,
  onAddAccount,
  onRegisterAndProposeMasterOwner,
  onProposeAdmin,
  onAcceptAdmin,
  onSetRoles,
  onRegisterAsset,
  onConfigureRoute,
  onSetPause,
  onResetGenesisAndBootstrap,
}) => {
  const [proposeTarget, setProposeTarget] = useState(state.accounts[1]?.ss58 || '');
  const [opDraft, setOpDraft] = useState<string>(state.routeOperator || '');
  const [gdDraft, setGdDraft] = useState<string>(state.emergencyGuardian || '');

  const [regAssetId, setRegAssetId] = useState('3');
  const [regSupplyCap, setRegSupplyCap] = useState('100000000');
  const [regEpochLimit, setRegEpochLimit] = useState('500000');

  const [routeIdDraft, setRouteIdDraft] = useState('101');
  const [routeDomain, setRouteDomain] = useState<DomainId>(4);
  const [routeFeeBps, setRouteFeeBps] = useState('25');
  const [routeMaxFlow, setRouteMaxFlow] = useState('10000000000');
  const [routeActive, setRouteActive] = useState(true);

  const [generatedMaster, setGeneratedMaster] = useState<MasterOwnerCredentials | null>(null);
  const [generatingKey, setGeneratingKey] = useState(false);
  const [keygenErr, setKeygenErr] = useState<string | null>(null);
  const [showMnemonic, setShowMnemonic] = useState(false);
  const [copiedEnv, setCopiedEnv] = useState(false);

  const [walletMode, setWalletMode] = useState<'create' | 'import'>('create');
  const [walletName, setWalletName] = useState('AlphaGenesis-MasterWallet');
  const [walletPassword, setWalletPassword] = useState('');
  const [creatingWallet, setCreatingWallet] = useState(false);
  const [walletErr, setWalletErr] = useState<string | null>(null);
  const [createdWallet, setCreatedWallet] = useState<EncryptedWalletResult | null>(null);
  const [showWalletMnemonic, setShowWalletMnemonic] = useState(false);
  const [copiedWalletMnemonic, setCopiedWalletMnemonic] = useState(false);

  const [importName, setImportName] = useState('AlphaGenesis-RecoveredWallet');
  const [importMnemonic, setImportMnemonic] = useState('');
  const [importPassword, setImportPassword] = useState('');
  const [importingWallet, setImportingWallet] = useState(false);
  const [importErr, setImportErr] = useState<string | null>(null);
  const [importedWallet, setImportedWallet] = useState<ImportedWalletResult | null>(null);

  const [formErr, setFormErr] = useState<string | null>(null);

  const handleGenerateMasterOwner = async () => {
    setGeneratingKey(true);
    setKeygenErr(null);
    setCopiedEnv(false);
    try {
      const data = await fetchJson<MasterOwnerCredentials & { error?: string }>(
        '/api/substrate/generate-master-owner',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }
      );
      if (!data.address || !data.mnemonic) {
        throw new Error(data.error || 'Failed to generate sr25519 keypair');
      }
      setGeneratedMaster(data);
    } catch (err) {
      setKeygenErr(err instanceof Error ? err.message : 'Key generation failed');
    } finally {
      setGeneratingKey(false);
    }
  };

  const handleCopyMasterEnv = async () => {
    if (!generatedMaster) return;
    const envBlock = [
      `MASTER_OWNER_NAME="${generatedMaster.name}"`,
      `MASTER_OWNER_ADDRESS="${generatedMaster.address}"`,
      `MASTER_OWNER_MNEMONIC="${generatedMaster.mnemonic}"`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(envBlock);
      setCopiedEnv(true);
      setTimeout(() => setCopiedEnv(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleCreateEncryptedWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setWalletErr(null);
    setCopiedWalletMnemonic(false);
    if (walletPassword.length < 10) {
      setWalletErr('Password must be at least 10 characters.');
      return;
    }
    setCreatingWallet(true);
    try {
      const data = await fetchJson<EncryptedWalletResult & { error?: string }>(
        '/api/substrate/create-wallet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            password: walletPassword,
            accountName: walletName.trim() || 'AlphaGenesis-MasterWallet',
          }),
        }
      );
      if (!data.address || !data.mnemonic || !data.keystoreJson) {
        throw new Error(data.error || 'Failed to create encrypted keystore JSON');
      }
      setCreatedWallet(data);
      setWalletPassword('');
      setShowWalletMnemonic(false);
    } catch (err) {
      setWalletErr(err instanceof Error ? err.message : 'Keystore creation failed');
    } finally {
      setCreatingWallet(false);
    }
  };

  const handleDownloadKeystore = () => {
    if (!createdWallet) return;
    const blob = new Blob([JSON.stringify(createdWallet.keystoreJson, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${createdWallet.address}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyWalletMnemonic = async () => {
    if (!createdWallet) return;
    try {
      await navigator.clipboard.writeText(createdWallet.mnemonic);
      setCopiedWalletMnemonic(true);
      setTimeout(() => setCopiedWalletMnemonic(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleImportWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportErr(null);
    const cleaned = importMnemonic.trim().replace(/\s+/g, ' ');
    if (!cleaned) {
      setImportErr('Enter a 12-word or 24-word BIP39 recovery phrase.');
      return;
    }
    if (importPassword.length > 0 && importPassword.length < 10) {
      setImportErr('Optional keystore password must be at least 10 characters.');
      return;
    }
    setImportingWallet(true);
    try {
      const data = await fetchJson<ImportedWalletResult & { error?: string }>(
        '/api/substrate/import-wallet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mnemonic: cleaned,
            password: importPassword || undefined,
            accountName: importName.trim() || 'AlphaGenesis-RecoveredWallet',
          }),
        }
      );
      if (!data.address) {
        throw new Error(data.error || 'Failed to recover sr25519 wallet');
      }
      setImportedWallet(data);
      setImportMnemonic('');
      setImportPassword('');
    } catch (err) {
      setImportErr(err instanceof Error ? err.message : 'Wallet recovery failed');
    } finally {
      setImportingWallet(false);
    }
  };

  const handleDownloadImportedKeystore = () => {
    if (!importedWallet?.keystoreJson) return;
    const blob = new Blob([JSON.stringify(importedWallet.keystoreJson, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${importedWallet.address}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isGeneratedRegistered = Boolean(
    generatedMaster && state.accounts.some((a) => a.ss58 === generatedMaster.address)
  );
  const isWalletRegistered = Boolean(
    createdWallet && state.accounts.some((a) => a.ss58 === createdWallet.address)
  );
  const isImportedRegistered = Boolean(
    importedWallet && state.accounts.some((a) => a.ss58 === importedWallet.address)
  );

  const handleRegister = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const id = Number(regAssetId);
    const meta = state.knownAssets.find((a) => a.assetId === id);
    const dec = meta?.decimals ?? 6;
    try {
      const cap = parseSubstrateAmount(regSupplyCap, dec);
      const epoch = parseSubstrateAmount(regEpochLimit, dec);
      onRegisterAsset(id, cap, epoch);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Invalid asset cap values');
    }
  };

  const handleRouteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const rid = Number(routeIdDraft);
    const fee = Number(routeFeeBps);
    if (!Number.isInteger(rid) || rid < 0) {
      setFormErr('route_id must be a u32 integer');
      return;
    }
    if (!Number.isInteger(fee) || fee < 0 || fee > 10000) {
      setFormErr('fee_bps must be between 0 and 10000');
      return;
    }
    if (!/^\d+$/.test(routeMaxFlow.trim())) {
      setFormErr('max_flow_per_window must be an atomic integer string');
      return;
    }
    onConfigureRoute(rid, routeDomain, fee, BigInt(routeMaxFlow.trim()), routeActive);
  };

  return (
    <div className="space-y-6">
      {/* Bootstrap Replay + Origin Switch */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Active Governance Signer &amp; Genesis Bootstrap
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Test RBAC authorization boundaries across RootOwner, RouteOperator, and EmergencyGuardian extrinsics.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {state.accounts.map((acc) => (
              <button
                key={acc.ss58}
                type="button"
                onClick={() => onSwitchOrigin(acc.ss58)}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  state.activeOrigin === acc.ss58
                    ? 'border-sky-600 bg-sky-50 text-sky-800 dark:border-sky-500 dark:bg-sky-950/50 dark:text-sky-300'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300'
                }`}
              >
                {acc.label}
              </button>
            ))}
            <button
              type="button"
              onClick={onResetGenesisAndBootstrap}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              Replay @polkadot/api Bootstrap
            </button>
          </div>
        </div>
      </div>

      {/* Master Owner Keypair Generator (sr25519 / ss58Format: 42) */}
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Master Owner Keypair Generator (sr25519 · ss58Format: 42)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Executes <span className="font-mono">@polkadot/util-crypto</span> &amp;{' '}
              <span className="font-mono">@polkadot/keyring</span> matching{' '}
              <span className="font-mono">scripts/generate-master-owner.ts</span>. Ephemeral client display only.
            </p>
          </div>
          <button
            type="button"
            disabled={generatingKey}
            onClick={handleGenerateMasterOwner}
            className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {generatingKey ? 'Generating sr25519...' : 'Generate Master Owner Keypair'}
          </button>
        </div>

        {keygenErr && (
          <p className="text-xs font-medium text-red-600 dark:text-red-400">{keygenErr}</p>
        )}

        {generatedMaster && (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400 mb-1">MASTER_OWNER_NAME</div>
                <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  {generatedMaster.name}
                </div>
              </div>
              <div className="md:col-span-2">
                <div className="text-slate-500 dark:text-slate-400 mb-1">MASTER_OWNER_ADDRESS</div>
                <div className="font-mono text-slate-900 dark:text-slate-100 break-all">
                  {generatedMaster.address}
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  MASTER_OWNER_MNEMONIC (12-word BIP39)
                </span>
                <button
                  type="button"
                  onClick={() => setShowMnemonic((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 whitespace-nowrap shrink-0"
                >
                  {showMnemonic ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {showMnemonic ? 'Hide' : 'Reveal'}
                </button>
              </div>
              <div className="rounded border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 break-all">
                {showMnemonic
                  ? generatedMaster.mnemonic
                  : generatedMaster.mnemonic
                      .split(' ')
                      .map(() => '••••')
                      .join(' ')}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleCopyMasterEnv}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                {copiedEnv ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedEnv ? 'Copied .env' : 'Copy .env'}
              </button>
              <button
                type="button"
                disabled={isGeneratedRegistered}
                onClick={() => {
                  onAddAccount({
                    ss58: generatedMaster.address,
                    label: generatedMaster.name,
                    uriHint: 'sr25519 (ss58:42)',
                  });
                  setProposeTarget(generatedMaster.address);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
              >
                <UserPlus className="h-3.5 w-3.5" />
                {isGeneratedRegistered ? 'Signer Added' : 'Add to Signers'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onRegisterAndProposeMasterOwner({
                    ss58: generatedMaster.address,
                    label: generatedMaster.name,
                    uriHint: 'sr25519 (ss58:42)',
                  });
                  setProposeTarget(generatedMaster.address);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
              >
                <UserCheck className="h-3.5 w-3.5" />
                Propose as RootOwner
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Encrypted Keystore Wallet Generator & Mnemonic Recovery */}
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Encrypted Keystore Wallet (sr25519 · Polkadot.js / SubWallet / Talisman JSON)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Generate a new 24-word wallet matching <span className="font-mono">scripts/create-wallet.ts</span> or
              recover an existing 12/24-word BIP39 mnemonic into an SS58 address and keystore JSON.
            </p>
          </div>

          <div className="inline-flex rounded-md bg-slate-100 p-1 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setWalletMode('create')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                walletMode === 'create'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Create New (24-Word)
            </button>
            <button
              type="button"
              onClick={() => setWalletMode('import')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                walletMode === 'import'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Recover / Import Mnemonic
            </button>
          </div>
        </div>

        {walletMode === 'create' ? (
          <form onSubmit={handleCreateEncryptedWallet} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Wallet Account Name
                </label>
                <input
                  type="text"
                  value={walletName}
                  onChange={(e) => setWalletName(e.target.value)}
                  maxLength={64}
                  placeholder="AlphaGenesis-MasterWallet"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Keystore Encryption Password (min 10 chars)
                </label>
                <input
                  type="password"
                  value={walletPassword}
                  onChange={(e) => setWalletPassword(e.target.value)}
                  minLength={10}
                  autoComplete="new-password"
                  placeholder="Enter strong password..."
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={creatingWallet}
                  className="w-full md:w-auto inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
                >
                  <Lock className="h-3.5 w-3.5" />
                  {creatingWallet ? 'Encrypting Keystore...' : 'Create Encrypted Wallet'}
                </button>
              </div>
            </div>

            {walletErr && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">{walletErr}</p>
            )}

            {createdWallet && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400 mb-1">Account Label</div>
                    <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                      {createdWallet.name}
                    </div>
                  </div>
                  <div className="md:col-span-2">
                    <div className="text-slate-500 dark:text-slate-400 mb-1">
                      Public SS58 Address (sr25519 · ss58Format: 42)
                    </div>
                    <div className="font-mono text-slate-900 dark:text-slate-100 break-all">
                      {createdWallet.address}
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      24-Word Recovery Phrase (store offline)
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowWalletMnemonic((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 whitespace-nowrap shrink-0"
                    >
                      {showWalletMnemonic ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      {showWalletMnemonic ? 'Hide' : 'Reveal'}
                    </button>
                  </div>
                  <div className="rounded border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 break-all">
                    {showWalletMnemonic
                      ? createdWallet.mnemonic
                      : createdWallet.mnemonic
                          .split(' ')
                          .map(() => '••••')
                          .join(' ')}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleCopyWalletMnemonic}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                  >
                    {copiedWalletMnemonic ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedWalletMnemonic ? 'Copied Phrase' : 'Copy 24-Word Phrase'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadKeystore}
                    className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download {shortSs58(createdWallet.address)}.json
                  </button>
                  <button
                    type="button"
                    disabled={isWalletRegistered}
                    onClick={() => {
                      onAddAccount({
                        ss58: createdWallet.address,
                        label: createdWallet.name,
                        uriHint: 'keystore-sr25519 (ss58:42)',
                      });
                      setProposeTarget(createdWallet.address);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {isWalletRegistered ? 'Signer Added' : 'Add to Signers'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onRegisterAndProposeMasterOwner({
                        ss58: createdWallet.address,
                        label: createdWallet.name,
                        uriHint: 'keystore-sr25519 (ss58:42)',
                      });
                      setProposeTarget(createdWallet.address);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    Propose as RootOwner
                  </button>
                </div>
              </div>
            )}
          </form>
        ) : (
          <form onSubmit={handleImportWallet} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                BIP39 Recovery Phrase (12 or 24 words, validated transiently and cleared on submit)
              </label>
              <textarea
                rows={2}
                value={importMnemonic}
                onChange={(e) => setImportMnemonic(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste your 12 or 24-word mnemonic phrase here..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Signer Label
                </label>
                <input
                  type="text"
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  maxLength={64}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Optional Keystore Password (min 10 chars)
                </label>
                <input
                  type="password"
                  value={importPassword}
                  onChange={(e) => setImportPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Leave blank to derive address only..."
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={importingWallet}
                  className="w-full md:w-auto inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  {importingWallet ? 'Deriving SS58...' : 'Derive & Recover Account'}
                </button>
              </div>
            </div>

            {importErr && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">{importErr}</p>
            )}

            {importedWallet && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400 mb-1">
                      Recovered Label ({importedWallet.wordCount} words)
                    </div>
                    <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                      {importedWallet.name}
                    </div>
                  </div>
                  <div className="md:col-span-2">
                    <div className="text-slate-500 dark:text-slate-400 mb-1">
                      Derived SS58 Address (sr25519 · ss58Format: 42)
                    </div>
                    <div className="font-mono text-slate-900 dark:text-slate-100 break-all">
                      {importedWallet.address}
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400 mb-1">sr25519 Public Key</div>
                  <div className="font-mono text-slate-700 dark:text-slate-300 break-all">
                    {importedWallet.publicKeyHex}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  {importedWallet.keystoreJson && (
                    <button
                      type="button"
                      onClick={handleDownloadImportedKeystore}
                      className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download {shortSs58(importedWallet.address)}.json
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isImportedRegistered}
                    onClick={() => {
                      onAddAccount({
                        ss58: importedWallet.address,
                        label: importedWallet.name,
                        uriHint: 'recovered-sr25519 (ss58:42)',
                      });
                      setProposeTarget(importedWallet.address);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {isImportedRegistered ? 'Signer Added' : 'Add to Signers'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onRegisterAndProposeMasterOwner({
                        ss58: importedWallet.address,
                        label: importedWallet.name,
                        uriHint: 'recovered-sr25519 (ss58:42)',
                      });
                      setProposeTarget(importedWallet.address);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    Propose as RootOwner
                  </button>
                </div>
              </div>
            )}
          </form>
        )}
      </div>

      {/* Role-Separated Controls Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* 2-Step Admin Ownership + Delegated Roles */}
        <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              2-Step RootOwner &amp; Delegated Roles (call_index 0–2)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Current RootOwner: <span className="font-mono">{shortSs58(state.rootOwner)}</span> · Pending:{' '}
              <span className="font-mono">{shortSs58(state.pendingOwner)}</span>
            </p>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              propose_admin(new_owner) / accept_admin()
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={proposeTarget}
                onChange={(e) => setProposeTarget(e.target.value)}
                className="flex-1 min-w-[180px] rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {state.accounts.map((acc) => (
                  <option key={acc.ss58} value={acc.ss58}>
                    {acc.label} ({shortSs58(acc.ss58)})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onProposeAdmin(proposeTarget)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
              >
                Propose Admin
              </button>
              <button
                type="button"
                onClick={onAcceptAdmin}
                className="inline-flex items-center gap-1 rounded-md bg-sky-700 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap"
              >
                <UserCheck className="h-3.5 w-3.5" />
                Accept Admin
              </button>
            </div>
          </div>

          <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  RouteOperator (Option&lt;AccountId&gt;)
                </label>
                <select
                  value={opDraft}
                  onChange={(e) => setOpDraft(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">None (Do Not Update)</option>
                  {state.accounts.map((acc) => (
                    <option key={acc.ss58} value={acc.ss58}>
                      {acc.label} ({shortSs58(acc.ss58)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  EmergencyGuardian (Option&lt;AccountId&gt;)
                </label>
                <select
                  value={gdDraft}
                  onChange={(e) => setGdDraft(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">None (Do Not Update)</option>
                  {state.accounts.map((acc) => (
                    <option key={acc.ss58} value={acc.ss58}>
                      {acc.label} ({shortSs58(acc.ss58)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => onSetRoles(opDraft || null, gdDraft || null)}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Shield className="h-3.5 w-3.5" />
                Submit set_roles()
              </button>
            </div>
          </div>
        </div>

        {/* EmergencyGuardian Pause Controls */}
        <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Emergency Circuit Breakers: set_pause (call_index 10)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Callable by EmergencyGuardian ({shortSs58(state.emergencyGuardian)}) or RootOwner.
            </p>
          </div>

          <div className="flex items-center justify-between rounded-md border border-slate-200 p-4 dark:border-slate-800">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Global Bridge Pause (asset_id: None)
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                Current state: {state.globalPaused ? 'PAUSED' : 'ACTIVE'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSetPause(null, !state.globalPaused)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                state.globalPaused
                  ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                  : 'bg-red-600 text-white hover:bg-red-700'
              }`}
            >
              {state.globalPaused ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Unpause Bridge
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  Pause Bridge
                </>
              )}
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {Object.entries(state.assets).map(([idStr, cfg]) => {
              const id = Number(idStr);
              const meta = state.knownAssets.find((a) => a.assetId === id);
              return (
                <div key={id} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      #{id} {meta?.symbol || 'Asset'}
                    </span>
                    <span className="ml-2 text-slate-500">
                      {cfg.paused ? 'AssetPaused' : 'Minting Active'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSetPause(id, !cfg.paused)}
                    className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {cfg.paused ? 'Unpause Asset' : 'Pause Asset'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Register Asset + Configure Route */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleRegister}
          className="rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              register_asset (call_index 3 · RootOwner)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Registers a new AssetId with max_supply_cap and epoch_mint_limit. Reverts with AssetAlreadyExists if present.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                AssetId (u32)
              </label>
              <input
                type="number"
                min={1}
                value={regAssetId}
                onChange={(e) => setRegAssetId(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                max_supply_cap (tokens)
              </label>
              <input
                type="text"
                value={regSupplyCap}
                onChange={(e) => setRegSupplyCap(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                epoch_mint_limit (tokens)
              </label>
              <input
                type="text"
                value={regEpochLimit}
                onChange={(e) => setRegEpochLimit(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap"
            >
              Submit register_asset()
            </button>
          </div>
        </form>

        <form
          onSubmit={handleRouteSubmit}
          className="rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              configure_route (call_index 9 · RouteOperator or RootOwner)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Configures ILP / Zone destination_domain, fee_bps, max_flow_per_window, and active toggle.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                route_id
              </label>
              <input
                type="number"
                value={routeIdDraft}
                onChange={(e) => setRouteIdDraft(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Domain
              </label>
              <select
                value={routeDomain}
                onChange={(e) => setRouteDomain(Number(e.target.value) as DomainId)}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {([1, 2, 3, 4] as DomainId[]).map((d) => (
                  <option key={d} value={d}>
                    {d} · {DOMAIN_LABELS[d]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                fee_bps
              </label>
              <input
                type="number"
                value={routeFeeBps}
                onChange={(e) => setRouteFeeBps(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                max_flow (atomic)
              </label>
              <input
                type="text"
                value={routeMaxFlow}
                onChange={(e) => setRouteMaxFlow(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {formErr && <p className="text-xs font-medium text-red-600 dark:text-red-400">{formErr}</p>}

          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={routeActive}
                onChange={(e) => setRouteActive(e.target.checked)}
                className="rounded border-slate-300"
              />
              Route active
            </label>
            <button
              type="submit"
              className="rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap"
            >
              Save Route Config
            </button>
          </div>
        </form>
      </div>

      {/* GenesisVaultManager: RPC Failover, Finality/Parity Health, Idempotent Bulk Claims & Root Dry-Run Gate */}
      <GenesisVaultManagerPanel state={state} onSetPause={onSetPause} />
    </div>
  );
};
