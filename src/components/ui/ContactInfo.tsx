import React from 'react';
import { Mail, Phone } from 'lucide-react';

export const EXAMFORGE_SUPPORT_PHONE = '+2348132786199';
export const EXAMFORGE_SUPPORT_EMAIL = 'officialtrusttech@gmail.com';

interface ContactDetailsListProps {
  variant?: 'directory' | 'footer';
  className?: string;
}

export const ContactDetailsList: React.FC<ContactDetailsListProps> = ({
  variant = 'directory',
  className = '',
}) => {
  if (variant === 'footer') {
    return (
      <div
        className={`flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-300 ${className}`}
      >
        <a
          href={`tel:${EXAMFORGE_SUPPORT_PHONE}`}
          aria-label={`Call ExamForge support at ${EXAMFORGE_SUPPORT_PHONE}`}
          className="inline-flex min-h-10 items-center gap-1.5 font-mono tabular-nums transition-colors hover:text-blue-700 hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:hover:text-blue-400"
        >
          <Phone className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
          <span>{EXAMFORGE_SUPPORT_PHONE}</span>
        </a>
        <a
          href={`mailto:${EXAMFORGE_SUPPORT_EMAIL}`}
          aria-label={`Email ExamForge support at ${EXAMFORGE_SUPPORT_EMAIL}`}
          className="inline-flex min-h-10 items-center gap-1.5 transition-colors hover:text-blue-700 hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:hover:text-blue-400 break-all sm:break-normal"
        >
          <Mail className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
          <span>{EXAMFORGE_SUPPORT_EMAIL}</span>
        </a>
      </div>
    );
  }

  return (
    <dl className={`divide-y divide-slate-200 dark:divide-slate-800 ${className}`}>
      <div className="flex flex-col gap-1 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Phone
        </dt>
        <dd>
          <a
            href={`tel:${EXAMFORGE_SUPPORT_PHONE}`}
            aria-label={`Call ExamForge support at ${EXAMFORGE_SUPPORT_PHONE}`}
            className="inline-flex min-h-11 items-center gap-2 font-mono text-sm font-medium tabular-nums text-slate-900 transition-colors hover:text-blue-700 hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:text-slate-100 dark:hover:text-blue-400"
          >
            <Phone className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <span>{EXAMFORGE_SUPPORT_PHONE}</span>
          </a>
        </dd>
      </div>

      <div className="flex flex-col gap-1 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Email
        </dt>
        <dd>
          <a
            href={`mailto:${EXAMFORGE_SUPPORT_EMAIL}`}
            aria-label={`Email ExamForge support at ${EXAMFORGE_SUPPORT_EMAIL}`}
            className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-slate-900 transition-colors hover:text-blue-700 hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:text-slate-100 dark:hover:text-blue-400 break-all sm:break-normal"
          >
            <Mail className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <span>{EXAMFORGE_SUPPORT_EMAIL}</span>
          </a>
        </dd>
      </div>
    </dl>
  );
};
