import React from 'react';
import { Info } from 'lucide-react';

interface DemoNoticeBannerProps {
  title: string;
  description: string;
}

export const DemoNoticeBanner: React.FC<DemoNoticeBannerProps> = ({
  title,
  description,
}) => {
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-100/80 px-4 py-3 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300"
    >
      <Info
        className="mt-0.5 h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400"
        aria-hidden="true"
      />
      <div className="min-w-0">
        <p className="font-medium text-slate-900 dark:text-slate-100">{title}</p>
        <p className="mt-0.5 text-slate-600 dark:text-slate-400">{description}</p>
      </div>
    </div>
  );
};
