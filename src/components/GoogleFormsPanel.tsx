import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ExternalLink,
  FileText,
  FolderOpen,
  MessageSquare,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  DriveFormSummary,
  GoogleFormResource,
  GoogleFormResponseRecord,
  addQuestionToGoogleForm,
  createGoogleForm,
  getGoogleForm,
  getGoogleFormResponses,
  listDriveForms,
  trashGoogleForm,
} from '../services/googleFormsApi';
import { GoogleSignInButton } from './GoogleSignInButton';

interface GoogleFormsPanelProps {
  accessToken: string | null;
  userEmail: string | null;
  isLoggingIn: boolean;
  onGoogleSignIn: () => Promise<void>;
}

type PendingAction =
  | {
      type: 'create_form';
      title: string;
      description: string;
      questions: { prompt: string; kind: 'text' | 'choice'; choices?: string[] }[];
    }
  | {
      type: 'add_question';
      formId: string;
      formTitle: string;
      prompt: string;
      kind: 'text' | 'choice';
      choices?: string[];
      insertIndex: number;
    }
  | {
      type: 'trash_form';
      formId: string;
      formTitle: string;
    };

export const GoogleFormsPanel: React.FC<GoogleFormsPanelProps> = ({
  accessToken,
  userEmail,
  isLoggingIn,
  onGoogleSignIn,
}) => {
  const [driveForms, setDriveForms] = useState<DriveFormSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [manualFormInput, setManualFormInput] = useState('');

  const [activeForm, setActiveForm] = useState<GoogleFormResource | null>(null);
  const [responses, setResponses] = useState<GoogleFormResponseRecord[]>([]);
  const [loadingForm, setLoadingForm] = useState(false);

  // Create form builder state
  const [newTitle, setNewTitle] = useState('Alpha Genesis Governance & Protocol Survey');
  const [newDesc, setNewDesc] = useState(
    'Collect validator, LP, and community feedback on upcoming multi-chain proposals.'
  );
  const [newFirstQuestion, setNewFirstQuestion] = useState(
    'Should AGP-14 increase ILP Route #101 hourly flow limits?'
  );
  const [newSecondQuestion, setNewSecondQuestion] = useState(
    'Share additional feedback on cross-chain settlement or DEX pairs.'
  );

  // Add question state
  const [appendPrompt, setAppendPrompt] = useState('');
  const [appendKind, setAppendKind] = useState<'choice' | 'text'>('choice');
  const [appendChoices, setAppendChoices] = useState('Aye, Nay, Abstain');

  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [executingAction, setExecutingAction] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const loadFormsList = useCallback(async () => {
    if (!accessToken) return;
    setLoadingList(true);
    setStatusNotice(null);
    try {
      const files = await listDriveForms(accessToken);
      setDriveForms(files);
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to list Google Forms from Drive.',
      });
    } finally {
      setLoadingList(false);
    }
  }, [accessToken]);

  useEffect(() => {
    if (accessToken) {
      void loadFormsList();
    } else {
      setDriveForms((prev) => (prev.length === 0 ? prev : []));
      setActiveForm((prev) => (prev === null ? prev : null));
      setResponses((prev) => (prev.length === 0 ? prev : []));
    }
  }, [accessToken, loadFormsList]);

  const handleInspectForm = async (formIdOrUrl: string) => {
    if (!accessToken || !formIdOrUrl.trim()) return;
    setLoadingForm(true);
    setStatusNotice(null);
    try {
      const [formObj, respList] = await Promise.all([
        getGoogleForm(accessToken, formIdOrUrl),
        getGoogleFormResponses(accessToken, formIdOrUrl),
      ]);
      setActiveForm(formObj);
      setResponses(respList);
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to load form details or responses.',
      });
    } finally {
      setLoadingForm(false);
    }
  };

  const executeConfirmedAction = async () => {
    if (!pendingAction || !accessToken) return;
    setExecutingAction(true);
    setStatusNotice(null);
    try {
      if (pendingAction.type === 'create_form') {
        const created = await createGoogleForm(accessToken, {
          title: pendingAction.title,
          description: pendingAction.description,
          questions: pendingAction.questions,
        });
        setActiveForm(created);
        setResponses([]);
        setStatusNotice({
          ok: true,
          text: `Created Google Form "${created.info?.title || pendingAction.title}".`,
        });
        await loadFormsList();
      } else if (pendingAction.type === 'add_question') {
        const updated = await addQuestionToGoogleForm(accessToken, pendingAction.formId, {
          prompt: pendingAction.prompt,
          kind: pendingAction.kind,
          choices: pendingAction.choices,
          insertIndex: pendingAction.insertIndex,
        });
        setActiveForm(updated);
        setAppendPrompt('');
        setStatusNotice({
          ok: true,
          text: `Added question to "${pendingAction.formTitle}".`,
        });
      } else if (pendingAction.type === 'trash_form') {
        await trashGoogleForm(accessToken, pendingAction.formId);
        if (activeForm?.formId === pendingAction.formId) {
          setActiveForm(null);
          setResponses([]);
        }
        setStatusNotice({
          ok: true,
          text: `Moved "${pendingAction.formTitle}" to Google Drive trash.`,
        });
        await loadFormsList();
      }
      setPendingAction(null);
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Google Forms operation failed.',
      });
      setPendingAction(null);
    } finally {
      setExecutingAction(false);
    }
  };

  if (!accessToken) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start gap-3">
          <FileText className="h-5 w-5 text-sky-700 dark:text-sky-400 mt-0.5 shrink-0" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Google Forms Governance &amp; Survey Hub
            </h2>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {userEmail
                ? `Signed in as ${userEmail}. Re-authenticate with Google Workspace permissions to create Google Forms, inspect Drive forms, and view live responses.`
                : 'Sign in with Google to browse your Google Forms, build governance feedback surveys, append questions, and review live form responses.'}
            </p>
          </div>
        </div>
        <div>
          <GoogleSignInButton
            onClick={() => void onGoogleSignIn()}
            disabled={isLoggingIn}
            label={isLoggingIn ? 'Signing in...' : 'Sign in with Google'}
          />
        </div>
      </div>
    );
  }

  const questionTitleById = new Map<string, string>();
  for (const item of activeForm?.items || []) {
    const qid = item.questionItem?.question?.questionId;
    if (qid && item.title) {
      questionTitleById.set(qid, item.title);
    }
  }

  return (
    <div className="space-y-6">
      {statusNotice && (
        <div
          className={`flex items-center justify-between gap-4 rounded-md border px-4 py-3 text-xs ${
            statusNotice.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
              : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300'
          }`}
        >
          <span>{statusNotice.text}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="font-medium hover:underline whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Drive Forms Explorer & Lookup */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <FolderOpen className="h-4 w-4 text-sky-700 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Your Google Forms
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void loadFormsList()}
              disabled={loadingList}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleInspectForm(manualFormInput);
            }}
            className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950"
          >
            <input
              type="text"
              value={manualFormInput}
              onChange={(e) => setManualFormInput(e.target.value)}
              placeholder="Paste Form ID or docs.google.com/forms/d/..."
              className="flex-1 min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={!manualFormInput.trim() || loadingForm}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
            >
              Open
            </button>
          </form>

          <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto dark:divide-slate-800">
            {driveForms.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                {loadingList
                  ? 'Loading Google Forms from Google Drive...'
                  : 'No Google Forms found in your Drive yet. Create one using the form builder.'}
              </div>
            ) : (
              driveForms.map((f) => {
                const selected = activeForm?.formId === f.id;
                return (
                  <div
                    key={f.id}
                    className={`flex items-center justify-between gap-3 px-5 py-3 text-xs ${
                      selected
                        ? 'bg-sky-50/70 dark:bg-sky-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleInspectForm(f.id)}
                      className="flex-1 text-left min-w-0"
                    >
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {f.name}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {f.id}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          type: 'trash_form',
                          formId: f.id,
                          formTitle: f.name,
                        })
                      }
                      aria-label={`Move ${f.name} to trash`}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Create New Governance / Community Google Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newTitle.trim()) return;
            const questions: { prompt: string; kind: 'text' | 'choice'; choices?: string[] }[] = [];
            if (newFirstQuestion.trim()) {
              questions.push({
                prompt: newFirstQuestion.trim(),
                kind: 'choice',
                choices: ['Aye', 'Nay', 'Abstain'],
              });
            }
            if (newSecondQuestion.trim()) {
              questions.push({
                prompt: newSecondQuestion.trim(),
                kind: 'text',
              });
            }
            setPendingAction({
              type: 'create_form',
              title: newTitle.trim(),
              description: newDesc.trim(),
              questions,
            });
          }}
          className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2">
            <Plus className="h-4 w-4 text-sky-700 dark:text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Create Google Form for DAO &amp; Community Feedback
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Form Title
              </label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                required
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Description
              </label>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Vote Question (Aye / Nay / Abstain)
                </label>
                <input
                  type="text"
                  value={newFirstQuestion}
                  onChange={(e) => setNewFirstQuestion(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Open Feedback Question
                </label>
                <input
                  type="text"
                  value={newSecondQuestion}
                  onChange={(e) => setNewSecondQuestion(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Review &amp; Create Google Form
          </button>
        </form>
      </div>

      {/* Selected Form Schema, Add Question & Live Responses */}
      {activeForm && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {activeForm.info?.title || 'Untitled Form'}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {activeForm.items?.length || 0} questions · {responses.length} responses
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {activeForm.responderUri && (
                <a
                  href={activeForm.responderUri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                >
                  Open Live Form
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => void handleInspectForm(activeForm.formId)}
                disabled={loadingForm}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingForm ? 'animate-spin' : ''}`} />
                Reload Responses
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
            {/* Questions + Append Question */}
            <div className="lg:col-span-5 p-6 space-y-4">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Form Questions
              </h4>
              <div className="space-y-2.5 text-xs">
                {(activeForm.items || []).length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400">No items in this form yet.</p>
                ) : (
                  (activeForm.items || []).map((item, idx) => (
                    <div
                      key={item.itemId || idx}
                      className="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {idx + 1}. {item.title || 'Untitled item'}
                      </div>
                      {item.questionItem?.question?.choiceQuestion?.options && (
                        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          Options:{' '}
                          {item.questionItem.question.choiceQuestion.options
                            .map((o) => o.value)
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!appendPrompt.trim()) return;
                  setPendingAction({
                    type: 'add_question',
                    formId: activeForm.formId,
                    formTitle: activeForm.info?.title || activeForm.formId,
                    prompt: appendPrompt.trim(),
                    kind: appendKind,
                    choices:
                      appendKind === 'choice'
                        ? appendChoices
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean)
                        : undefined,
                    insertIndex: activeForm.items?.length || 0,
                  });
                }}
                className="border-t border-slate-200 pt-4 space-y-2.5 dark:border-slate-800"
              >
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Append Question
                </div>
                <input
                  type="text"
                  value={appendPrompt}
                  onChange={(e) => setAppendPrompt(e.target.value)}
                  placeholder="Enter new question prompt..."
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={appendKind}
                    onChange={(e) => setAppendKind(e.target.value as 'choice' | 'text')}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="choice">Multiple Choice</option>
                    <option value="text">Paragraph Text</option>
                  </select>
                  {appendKind === 'choice' && (
                    <input
                      type="text"
                      value={appendChoices}
                      onChange={(e) => setAppendChoices(e.target.value)}
                      placeholder="Comma-separated options"
                      className="flex-1 min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  )}
                </div>
                <button
                  type="submit"
                  disabled={!appendPrompt.trim()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Question
                </button>
              </form>
            </div>

            {/* Live Form Responses */}
            <div className="lg:col-span-7 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-sky-700 dark:text-sky-400" />
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Submitted Responses ({responses.length})
                </h4>
              </div>

              {responses.length === 0 ? (
                <div className="rounded-md border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  No responses submitted yet. Share the Live Form link above to collect responses.
                </div>
              ) : (
                <div className="space-y-3 max-h-[420px] overflow-y-auto">
                  {responses.map((r) => (
                    <div
                      key={r.responseId}
                      className="rounded-md border border-slate-200 bg-slate-50/70 p-4 text-xs space-y-2 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span>Response #{r.responseId.slice(0, 10)}</span>
                        <span>
                          {r.lastSubmittedTime
                            ? new Date(r.lastSubmittedTime).toLocaleString()
                            : ''}
                        </span>
                      </div>
                      {r.respondentEmail && (
                        <div className="text-[11px] text-slate-600 dark:text-slate-300">
                          Respondent: {r.respondentEmail}
                        </div>
                      )}
                      <div className="space-y-1.5 pt-1">
                        {Object.entries(r.answers || {}).map(([qid, ans]) => {
                          const values = (ans.textAnswers?.answers || [])
                            .map((a) => a.value)
                            .filter(Boolean)
                            .join(', ');
                          return (
                            <div key={qid}>
                              <span className="font-medium text-slate-700 dark:text-slate-300">
                                {questionTitleById.get(qid) || qid}:{' '}
                              </span>
                              <span className="text-slate-900 dark:text-slate-100">
                                {values || '—'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Confirmation Modal for Workspace Mutations */}
      {pendingAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="max-w-md w-full rounded-lg border border-slate-200 bg-white p-6 space-y-4 shadow-lg dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {pendingAction.type === 'trash_form'
                ? 'Confirm Move Form to Trash'
                : pendingAction.type === 'create_form'
                  ? 'Confirm Create Google Form'
                  : 'Confirm Update Google Form'}
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {pendingAction.type === 'trash_form'
                ? `Move "${pendingAction.formTitle}" to Google Drive trash? You can restore it from Drive Trash within 30 days.`
                : pendingAction.type === 'create_form'
                  ? `Create a new Google Form titled "${pendingAction.title}" with ${pendingAction.questions.length} question(s) in your Google Drive?`
                  : `Add question "${pendingAction.prompt}" to Google Form "${pendingAction.formTitle}"?`}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={executingAction}
                onClick={() => setPendingAction(null)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={executingAction}
                onClick={() => void executeConfirmedAction()}
                className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60 ${
                  pendingAction.type === 'trash_form'
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-sky-700 hover:bg-sky-800'
                }`}
              >
                <Check className="h-3.5 w-3.5" />
                {executingAction
                  ? 'Applying...'
                  : pendingAction.type === 'trash_form'
                    ? 'Move to Trash'
                    : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
