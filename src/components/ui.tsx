import { Loader2, X } from 'lucide-react';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'icon';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  loading?: boolean;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo';
  const sizeCls =
    variant === 'icon'
      ? size === 'sm'
        ? 'w-8 h-8'
        : 'w-9 h-9'
      : size === 'sm'
        ? 'px-3 py-1.5 text-xs'
        : 'px-4 py-2 text-sm';
  const variantCls: Record<ButtonVariant, string> = {
    primary: 'bg-primary text-on-primary border border-indigo/40 hover:bg-indigo',
    secondary: 'bg-surface-secondary text-on-surface border border-border hover:border-indigo/60',
    danger: 'bg-error-container text-on-error-container border border-error/40 hover:bg-error hover:text-on-error',
    ghost: 'text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary border border-transparent',
    icon: 'bg-surface-secondary text-on-surface-muted border border-border hover:text-on-surface hover:border-indigo/60',
  };
  return (
    <button
      disabled={disabled || loading}
      className={`${base} ${sizeCls} ${variantCls[variant]} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function Card({
  className = '',
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <article className={`bg-surface border border-border rounded-xl p-5 ${className}`}>
      {children}
    </article>
  );
}

export function CardHeader({
  title,
  description,
  action,
  className = '',
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`flex flex-wrap items-start justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <h2 className="text-headline-md text-on-surface truncate">{title}</h2>
        {description && <p className="text-body-md text-on-surface-muted mt-0.5">{description}</p>}
      </div>
      {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
    </header>
  );
}

export function PageHeader({
  title,
  description,
  badge,
  actions,
}: {
  title: string;
  description?: string;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-headline-lg text-on-surface tracking-tight">{title}</h1>
          {badge}
        </div>
        {description && <p className="text-body-md text-on-surface-muted mt-1">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
    </section>
  );
}

export function KpiCard({
  label,
  value,
  sublabel,
  icon,
  tone = 'primary',
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  icon: ReactNode;
  tone?: 'primary' | 'secondary' | 'success';
}) {
  const iconTone =
    tone === 'secondary'
      ? 'bg-secondary-container text-on-secondary-container border-secondary/30'
      : tone === 'success'
        ? 'bg-success-container text-on-success-container border-success/30'
        : 'bg-primary-container text-on-primary-container border-indigo/30';

  return (
    <article className="bg-surface border border-border rounded-xl p-5 flex flex-col justify-between gap-3 h-full">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-label-md text-on-surface-muted truncate">{label}</h2>
          <p className="text-2xl lg:text-3xl font-bold tracking-tight text-on-surface tabular-nums mt-1">
            {value}
          </p>
        </div>
        <div className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${iconTone}`}>
          {icon}
        </div>
      </header>
      {sublabel && <p className="text-label-md text-on-surface-muted">{sublabel}</p>}
    </article>
  );
}

export function Badge({
  tone = 'neutral',
  dot = false,
  children,
  className = '',
}: {
  tone?: 'neutral' | 'primary' | 'secondary' | 'success' | 'warning' | 'error';
  dot?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const toneCls: Record<string, string> = {
    neutral: 'bg-surface-secondary text-on-surface-muted border-border',
    primary: 'bg-primary-container text-on-primary-container border-indigo/30',
    secondary: 'bg-secondary-container text-on-secondary-container border-secondary/30',
    success: 'bg-success-container text-on-success-container border-success/30',
    warning: 'bg-warning-container text-on-warning-container border-warning/30',
    error: 'bg-error-container text-on-error-container border-error/30',
  };
  const dotCls: Record<string, string> = {
    neutral: 'bg-on-surface-muted',
    primary: 'bg-indigo',
    secondary: 'bg-secondary',
    success: 'bg-success',
    warning: 'bg-warning',
    error: 'bg-error',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-label-sm whitespace-nowrap shrink-0 ${toneCls[tone]} ${className}`}
    >
      {dot && <span className={`w-2 h-2 rounded-full shrink-0 ${dotCls[tone]}`} aria-hidden="true" />}
      {children}
    </span>
  );
}

export function Input({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-on-surface text-body-md placeholder-on-surface-muted focus:border-indigo focus:ring-1 focus:ring-indigo focus:outline-none ${className}`}
      {...rest}
    />
  );
}

export function Select({ className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`px-3 py-2 rounded-lg bg-surface border border-border text-on-surface text-body-md focus:border-indigo focus:ring-1 focus:ring-indigo focus:outline-none cursor-pointer ${className}`}
      {...rest}
    >
      {children}
    </select>
  );
}

export function Textarea({ className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={`w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-on-surface text-body-md placeholder-on-surface-muted focus:border-indigo focus:ring-1 focus:ring-indigo focus:outline-none resize-none ${className}`}
      {...rest}
    />
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <section className="bg-surface border border-border rounded-xl p-10 flex flex-col items-center justify-center text-center gap-3 min-h-[280px]">
      <div className="w-12 h-12 rounded-xl bg-surface-secondary border border-border text-on-surface-muted flex items-center justify-center">
        {icon}
      </div>
      <h2 className="text-headline-md text-on-surface">{title}</h2>
      <p className="text-body-md text-on-surface-muted max-w-md leading-relaxed">{description}</p>
      {action && <div className="mt-1">{action}</div>}
    </section>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-lg',
  actions,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-background/80 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className={`bg-surface border border-border rounded-xl ${maxWidth} w-full max-h-[88vh] flex flex-col shadow-2xl overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-border flex items-start justify-between gap-4 no-print">
          <div className="min-w-0">
            <h2 className="text-headline-md text-on-surface truncate">{title}</h2>
            {subtitle && <p className="text-label-md text-on-surface-muted mt-0.5 truncate">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {actions}
            <Button variant="icon" size="sm" onClick={onClose} aria-label="Close modal">
              <X className="w-4 h-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
