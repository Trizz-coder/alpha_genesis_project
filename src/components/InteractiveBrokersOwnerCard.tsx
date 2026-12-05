import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  KeyRound,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';

export interface IbkrPublicKit {
  publicSignaturePem: string;
  publicEncryptionPem: string;
  dhParamPem: string;
}

export interface IbkrStatusResponse {
  ok: boolean;
  allowLive: boolean;
  paperOnly: boolean;
  hasGeneratedKit: boolean;
  hasPublicKit: boolean;
  publicKit: IbkrPublicKit | null;
  generatedAt: string | null;
  consumerKeyConfigured: boolean;
  consumerKeyValid: boolean;
  consumerKeyMasked: string | null;
  accessTokenConfigured: boolean;
  accessTokenSecretConfigured: boolean;
  signatureKeyConfigured: boolean;
  encryptionKeyConfigured: boolean;
  dhPrimeConfigured: boolean;
  accountIdConfigured: boolean;
  accountIdMasked: string | null;
  isPaperAccount: boolean;
  readyForConnection: boolean;
  missingSecret: string | null;
}

interface InteractiveBrokersOwnerCardProps {
  firebaseUser?: FirebaseUser | null;
  onStatusChange?: (status: IbkrStatusResponse) => void;
}

const IBKR_CHECKLIST: string[] = [
  'Open the IBKR login page, add &action=OAUTH to the address, log in (separate OAuth portal, not a Client Portal menu).',
  'Save the 9-letter consumer key.',
  'Upload the three public files.',
  'Generate Token; copy token + secret once into Secrets.',
  'Turn on "Enable OAuth Access".',
  'Activation can take 24 hours or more, often after weekend maintenance — a failed first test is not a reason to regenerate.',
];

function validateConsumerKeyFormat(value: string): boolean {
  return /^[A-Z]{9}$/.test(value.trim());
}

function downloadPemFile(filename: string, contents: string) {
  const blob = new Blob([contents], { type: 'application/x-pem-file;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const InteractiveBrokersOwnerCard: React.FC<InteractiveBrokersOwnerCardProps> = ({
  firebaseUser,
  onStatusChange,
}) => {
  const [status, setStatus] = useState<IbkrStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  const [generatingKit, setGeneratingKit] = useState(false);
  const [confirmRegenOpen, setConfirmRegenOpen] = useState(false);
  const [kitMessage, setKitMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const [consumerKeyInput, setConsumerKeyInput] = useState('');
  const [accountIdInput, setAccountIdInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [consumerKeyFeedback, setConsumerKeyFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    text: string;
    accountIds?: string[];
  } | null>(null);

  const buildAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (firebaseUser) {
      try {
        const token = await firebaseUser.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch {
        // Proceed cleanly
      }
    }
    return headers;
  }, [firebaseUser]);

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const fetchStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const resp = await fetch('/api/ibkr/status');
      const data = (await resp.json()) as IbkrStatusResponse;
      if (resp.ok && data.ok) {
        setStatus(data);
        onStatusChangeRef.current?.(data);
      }
    } catch {
      // Keep previous status if offline
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const runGenerateKit = async () => {
    setGeneratingKit(true);
    setKitMessage(null);
    setConfirmRegenOpen(false);
    try {
      const headers = await buildAuthHeaders();
      const resp = await fetch('/api/ibkr/generate-kit', {
        method: 'POST',
        headers,
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        warning?: string;
        generatedAt?: string;
      };
      if (!resp.ok || !data.ok) {
        setKitMessage({ ok: false, text: data.error || 'Failed to generate IBKR OAuth key kit.' });
        return;
      }
      setKitMessage({
        ok: true,
        text: 'IBKR OAuth kit generated on the server. Private keys and DH prime stay server-side; download the three public PEM files below.',
      });
      await fetchStatus();
    } catch (err) {
      setKitMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to generate IBKR kit.',
      });
    } finally {
      setGeneratingKit(false);
    }
  };

  const handleGenerateClick = () => {
    if (status?.hasGeneratedKit || status?.hasPublicKit) {
      setConfirmRegenOpen(true);
      return;
    }
    void runGenerateKit();
  };

  const handleSaveConsumerKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = consumerKeyInput.trim();
    if (!validateConsumerKeyFormat(cleaned)) {
      setConsumerKeyFeedback({
        ok: false,
        text: 'Consumer key must be exactly 9 uppercase letters A-Z (e.g. ALPHAGENK).',
      });
      return;
    }

    setSavingKey(true);
    setConsumerKeyFeedback(null);
    try {
      const headers = await buildAuthHeaders();
      const resp = await fetch('/api/ibkr/consumer-key', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          consumerKey: cleaned,
          ...(accountIdInput.trim() ? { accountId: accountIdInput.trim().toUpperCase() } : {}),
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; message?: string; error?: string };
      if (!resp.ok || !data.ok) {
        setConsumerKeyFeedback({
          ok: false,
          text: data.error || 'Unable to save IBKR consumer key.',
        });
        return;
      }
      setConsumerKeyFeedback({
        ok: true,
        text: data.message || 'Consumer key saved in server-side secret storage.',
      });
      setConsumerKeyInput('');
      await fetchStatus();
    } catch (err) {
      setConsumerKeyFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Consumer key request failed.',
      });
    } finally {
      setSavingKey(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      const headers = await buildAuthHeaders();
      const resp = await fetch('/api/ibkr/test-connection', {
        method: 'POST',
        headers,
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        accountIds?: string[];
        message?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setTestResult({
          ok: false,
          text: data.error || 'IBKR connection test failed.',
        });
        return;
      }
      setTestResult({
        ok: true,
        accountIds: data.accountIds || [],
        text: data.message || 'Connected to Interactive Brokers.',
      });
      await fetchStatus();
    } catch (err) {
      setTestResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to reach IBKR test-connection endpoint.',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const publicKit = status?.publicKit ?? null;

  return (
    <section className="glass-panel rounded-xl p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-4 dark:border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <KeyRound className="h-5 w-5 text-sky-600 dark:text-sky-400 shrink-0" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Interactive Brokers
              </h3>
              <span
                className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  status?.allowLive
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                }`}
              >
                {status?.allowLive ? 'Live Override Armed' : 'Paper only'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Server-side OAuth 1.0a setup (US listings only · DU paper account first · keys never reach browser code)
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void fetchStatus()}
          disabled={loadingStatus}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          Refresh Status
        </button>
      </div>

      {/* Status Matrix (no secret values exposed) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">OAuth Key Kit</div>
          <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
            {status?.signatureKeyConfigured && status?.encryptionKeyConfigured && status?.dhPrimeConfigured
              ? 'Stored Server-Side'
              : 'Not Generated'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Consumer Key</div>
          <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
            {status?.consumerKeyConfigured
              ? `${status.consumerKeyMasked || 'Saved'} (${status.consumerKeyValid ? 'Valid' : 'Invalid'})`
              : 'Missing'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Access Token + Secret</div>
          <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
            {status?.accessTokenConfigured && status?.accessTokenSecretConfigured
              ? 'Set in Secrets'
              : 'Add to Secrets'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">IBKR Account Gate</div>
          <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
            {status?.accountIdConfigured
              ? `${status.accountIdMasked} (${status.isPaperAccount ? 'DU Paper' : 'Live'})`
              : 'DU Paper Default'}
          </div>
        </div>
      </div>

      {/* Step A: Generate IBKR Kit + Download Public PEMs */}
      <div className="rounded-lg border border-slate-200/80 bg-white/70 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              1. RSA Signature, Encryption &amp; DH Key Kit
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Calls <span className="font-mono">generateIbkrOAuthKit()</span> on the server, stores both private keys + DH prime hex in server-side secret storage, and unlocks downloads for the 3 public files.
            </p>
          </div>
          <button
            type="button"
            onClick={handleGenerateClick}
            disabled={generatingKit}
            className="rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
          >
            {generatingKit ? 'Generating...' : 'Generate IBKR kit'}
          </button>
        </div>

        {confirmRegenOpen && (
          <div className="rounded-md border border-amber-400/70 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-100 space-y-2">
            <div className="flex items-start gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>Generating a new kit restarts IBKR&apos;s activation clock and replaces the old keys.</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void runGenerateKit()}
                className="rounded bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
              >
                Confirm &amp; Replace Existing Keys
              </button>
              <button
                type="button"
                onClick={() => setConfirmRegenOpen(false)}
                className="rounded border border-amber-400/70 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-900/40"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {kitMessage && (
          <div
            className={`rounded-md border px-3 py-2 text-xs ${
              kitMessage.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
            }`}
          >
            {kitMessage.text}
          </div>
        )}

        {publicKit && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => downloadPemFile('public_signature.pem', publicKit.publicSignaturePem)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <Download className="h-3.5 w-3.5" />
              public_signature.pem
            </button>
            <button
              type="button"
              onClick={() => downloadPemFile('public_encryption.pem', publicKit.publicEncryptionPem)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <Download className="h-3.5 w-3.5" />
              public_encryption.pem
            </button>
            <button
              type="button"
              onClick={() => downloadPemFile('dhparam.pem', publicKit.dhParamPem)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <Download className="h-3.5 w-3.5" />
              dhparam.pem
            </button>
          </div>
        )}
      </div>

      {/* Step B: Consumer Key + Test Connection */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form
          onSubmit={(e) => void handleSaveConsumerKey(e)}
          className="rounded-lg border border-slate-200/80 bg-white/70 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-900/60"
        >
          <div>
            <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              2. Consumer Key &amp; Paper Account ID
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Consumer key must be exactly 9 uppercase letters A-Z. Paper account IDs start with <span className="font-mono">DU</span>.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Consumer Key (9 letters A-Z)
              </label>
              <input
                type="text"
                maxLength={12}
                value={consumerKeyInput}
                onChange={(e) => setConsumerKeyInput(e.target.value)}
                placeholder="ALPHAGENK"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Paper Account ID (Optional)
              </label>
              <input
                type="text"
                maxLength={16}
                value={accountIdInput}
                onChange={(e) => setAccountIdInput(e.target.value)}
                placeholder="DU1234567"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {consumerKeyFeedback && (
            <div
              className={`rounded-md border px-3 py-2 text-xs ${
                consumerKeyFeedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
              }`}
            >
              {consumerKeyFeedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={savingKey}
            className="rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            {savingKey ? 'Validating...' : 'Save Consumer Key'}
          </button>
        </form>

        <div className="rounded-lg border border-slate-200/80 bg-white/70 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                3. Test Connection
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Calls <span className="font-mono">getAccounts()</span> on the server and displays account IDs or exact IBKR error text.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={testingConn}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {testingConn ? 'Testing...' : 'Test connection'}
            </button>
          </div>

          {testResult ? (
            <div
              className={`rounded-md border px-3 py-2.5 text-xs space-y-1 ${
                testResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                  : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {testResult.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
                )}
                <span>{testResult.text}</span>
              </div>
              {testResult.accountIds && testResult.accountIds.length > 0 && (
                <div className="font-mono text-[11px]">
                  Returned Account IDs: {testResult.accountIds.join(', ')}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              {status?.missingSecret
                ? `Pending setup — Missing IBKR secret: ${status.missingSecret}`
                : 'All required IBKR secrets detected on server. Click "Test connection" to verify.'}
            </div>
          )}
        </div>
      </div>

      {/* Registration Checklist */}
      <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-4 space-y-2 dark:border-slate-800 dark:bg-slate-950/60">
        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          IBKR OAuth Registration Checklist
        </div>
        <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
          {IBKR_CHECKLIST.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      </div>
    </section>
  );
};
