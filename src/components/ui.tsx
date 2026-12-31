import React, { useEffect } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Cookie,
  Droplets,
  HeartPulse,
  Info,
  Package,
  Pill,
  Shirt,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';

export type StatusTone = 'green' | 'amber' | 'red' | 'neutral';

/** Status indicator ALWAYS pairs semantic color with an icon and text label (never hue-only). */
export function StatusLabel({
  tone,
  label,
  className = '',
}: {
  tone: StatusTone;
  label: string;
  className?: string;
}) {
  const styles: Record<StatusTone, string> = {
    green: 'text-[#15803D] bg-[#ECFDF3]',
    amber: 'text-[#B45309] bg-[#FEF6E7]',
    red: 'text-[#B91C1C] bg-[#FEECEC]',
    neutral: 'text-[#63534B] bg-[#F7EEE8]',
  };
  const Icon =
    tone === 'green'
      ? CheckCircle2
      : tone === 'amber'
        ? AlertTriangle
        : tone === 'red'
          ? AlertCircle
          : Info;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${styles[tone]} ${className}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function SectionIcon({ name, className = 'w-4 h-4' }: { name: string; className?: string }) {
  const key = name.toLowerCase();
  if (key.includes('pill') || key.includes('drug')) return <Pill className={className} />;
  if (key.includes('spark') || key.includes('toiletr')) return <Sparkles className={className} />;
  if (key.includes('cook') || key.includes('snack')) return <Cookie className={className} />;
  if (key.includes('drop') || key.includes('drink') || key.includes('water')) return <Droplets className={className} />;
  if (key.includes('shirt') || key.includes('cloth')) return <Shirt className={className} />;
  if (key.includes('heart') || key.includes('health')) return <HeartPulse className={className} />;
  if (key.includes('tag')) return <Tag className={className} />;
  return <Package className={className} />;
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="soft-card p-10 md:p-14 flex flex-col items-center justify-center text-center">
      <div className="w-12 h-12 rounded-2xl bg-[#FFF4EC] text-[#C4663A] flex items-center justify-center mb-4">
        {icon}
      </div>
      <h3 className="text-lg font-semibold text-[#1A1614] mb-1.5">{title}</h3>
      <p className="text-sm text-[#63534B] max-w-md mb-6 leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="px-5 py-2.5 rounded-xl bg-[#F4A27A] hover:bg-[#EB8E61] text-[#1A1614] text-sm font-semibold transition-colors whitespace-nowrap"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="soft-card overflow-hidden">
      <div className="p-5 border-b border-[#EFE0D6] flex gap-4">
        {Array.from({ length: cols }).map((_, i) => (
          <div key={i} className="h-3.5 rounded bg-[#F5E7DD] animate-pulse flex-1" />
        ))}
      </div>
      <div className="divide-y divide-[#F4E8DF]">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="px-5 py-4 flex gap-4 items-center">
            {Array.from({ length: cols }).map((_, c) => (
              <div
                key={c}
                className="h-4 rounded bg-[#FAF1EA] animate-pulse flex-1"
                style={{ opacity: 1 - r * 0.08 }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardSkeleton() {
  return (
    <div className="soft-card p-6 space-y-3 animate-pulse">
      <div className="h-3.5 w-24 rounded bg-[#F5E7DD]" />
      <div className="h-8 w-36 rounded bg-[#EFE0D6]" />
      <div className="h-3 w-28 rounded bg-[#FAF1EA]" />
    </div>
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  maxWidth = 'max-w-lg',
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1A1614]/40 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`soft-card w-full ${maxWidth} max-h-[90vh] flex flex-col overflow-hidden`}>
        <div className="px-6 py-5 border-b border-[#EFE0D6] flex items-start justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-bold text-[#1A1614]">{title}</h2>
            {subtitle && <p className="text-xs text-[#63534B] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-xl text-[#63534B] hover:bg-[#FFF4EC] hover:text-[#1A1614] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto peach-scroll">{children}</div>
      </div>
    </div>
  );
}

export interface ToastMessage {
  id: string;
  tone: 'success' | 'error' | 'info';
  text: string;
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(onDismiss, 4500);
    return () => window.clearTimeout(t);
  }, [toast, onDismiss]);

  if (!toast) return null;
  const styles =
    toast.tone === 'success'
      ? 'bg-[#FFFFFF] border-[#BBF7D0] text-[#15803D]'
      : toast.tone === 'error'
        ? 'bg-[#FFFFFF] border-[#FECACA] text-[#B91C1C]'
        : 'bg-[#FFFFFF] border-[#F4A27A] text-[#1A1614]';
  const Icon =
    toast.tone === 'success'
      ? CheckCircle2
      : toast.tone === 'error'
        ? AlertCircle
        : Info;

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] max-w-md w-[calc(100%-2rem)] no-print">
      <div className={`flex items-center gap-3 px-4 py-3.5 rounded-2xl border shadow-lg ${styles}`}>
        <Icon className="w-5 h-5 shrink-0" />
        <p className="text-sm font-medium text-[#1A1614] flex-1">{toast.text}</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="p-1 rounded-lg hover:bg-[#FFF4EC] text-[#63534B]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function PrimaryButton({
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#F4A27A] hover:bg-[#EB8E61] disabled:opacity-50 disabled:cursor-not-allowed text-[#1A1614] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C4663A] ${className}`}
    >
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FFF4EC] hover:bg-[#FDE5D4] border border-[#EAD4C5] disabled:opacity-50 disabled:cursor-not-allowed text-[#1A1614] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C4663A] ${className}`}
    >
      {children}
    </button>
  );
}

export const inputClass =
  'w-full px-3.5 py-2.5 rounded-xl bg-[#FFFBF8] border border-[#E5D2C5] text-sm text-[#1A1614] placeholder:text-[#9A8478] focus:outline-none focus:border-[#D98256] focus:ring-2 focus:ring-[#F4A27A]/25 transition-colors';

export const labelClass = 'block text-xs font-semibold text-[#5C4D46] mb-1.5';
