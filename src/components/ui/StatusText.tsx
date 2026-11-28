import React from 'react';
import { AlertCircle, CheckCircle2, Clock, FileSearch, ScanText } from 'lucide-react';
import type { ProcessingStatus } from '../../types/domain';

interface StatusTextProps {
  status: ProcessingStatus;
  isDemo?: boolean;
}

const STATUS_MAP: Record<
  ProcessingStatus,
  { label: string; colorClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  ready: {
    label: 'Extracted',
    colorClass: 'text-emerald-700 dark:text-emerald-400',
    Icon: CheckCircle2,
  },
  uploading: {
    label: 'Uploading',
    colorClass: 'text-blue-700 dark:text-blue-400',
    Icon: Clock,
  },
  extracting: {
    label: 'Extracting Text',
    colorClass: 'text-amber-700 dark:text-amber-400',
    Icon: Clock,
  },
  no_text_ocr_required: {
    label: 'Scanned (OCR Required)',
    colorClass: 'text-amber-700 dark:text-amber-400',
    Icon: ScanText,
  },
  preview_only: {
    label: 'Demo Preview',
    colorClass: 'text-blue-700 dark:text-blue-400',
    Icon: FileSearch,
  },
  queued: {
    label: 'Queued',
    colorClass: 'text-slate-600 dark:text-slate-400',
    Icon: Clock,
  },
  error: {
    label: 'Extraction Failed',
    colorClass: 'text-red-700 dark:text-red-400',
    Icon: AlertCircle,
  },
};

export const StatusText: React.FC<StatusTextProps> = ({ status, isDemo = false }) => {
  const { label, colorClass, Icon } = STATUS_MAP[status];
  const displayLabel = isDemo && status === 'ready' ? 'Ready (Demo)' : label;

  return (
    <span className={`inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap ${colorClass}`}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{displayLabel}</span>
    </span>
  );
};
