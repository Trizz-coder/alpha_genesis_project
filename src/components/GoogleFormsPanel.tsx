import React from 'react';

interface AlphaFormsPanelProps {
  userEmail?: string | null;
  onOpenAccount?: () => void;
}

// Governance feedback forms now run under Alpha Genesis accounts.
// The old Google Workspace Forms integration has been removed.
export const GoogleFormsPanel: React.FC<AlphaFormsPanelProps> = ({ userEmail, onOpenAccount }) => (
  <section className="glass-panel rounded-xl p-6 space-y-3">
    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Governance Feedback</h2>
    <p className="text-sm text-slate-600 dark:text-slate-400">
      {userEmail
        ? `Signed in as ${userEmail}. Feedback surveys will be tied to your Alpha Genesis account.`
        : 'Create an Alpha Genesis account or sign in to take part in governance feedback surveys.'}
    </p>
    {!userEmail && onOpenAccount && (
      <button
        type="button"
        onClick={onOpenAccount}
        className="rounded-md bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
      >
        Create account / Sign in
      </button>
    )}
  </section>
);
