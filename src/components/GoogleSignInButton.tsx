import React from 'react';
import { UserPlus } from 'lucide-react';

interface AlphaAccountButtonProps {
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}

export const AlphaAccountButton: React.FC<AlphaAccountButtonProps> = ({
  onClick,
  disabled = false,
  label = 'Create account / Sign in',
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 shadow-xs hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
  >
    <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
    <span>{label}</span>
  </button>
);
