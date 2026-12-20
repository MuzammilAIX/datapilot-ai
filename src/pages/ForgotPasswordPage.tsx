import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { AuthLayout } from '../components/AuthLayout';
import { Badge, Button, Input } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';
import { apiFetch } from '../lib/apiClient';

type ResetStep = 'email' | 'code' | 'new-password' | 'done';

function formatCountdown(totalSec: number): string {
  const safe = Math.max(0, totalSec);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ForgotPasswordPage() {
  const { authPrefillIdentifier, setAuthPrefillIdentifier, setRoute, showToast } = useWorkspace();

  const [step, setStep] = useState<ResetStep>('email');
  const [email, setEmail] = useState(authPrefillIdentifier.includes('@') ? authPrefillIdentifier : '');
  const [code, setCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);

  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(120);
  const [deliveryInfo, setDeliveryInfo] = useState<{
    delivery: 'email' | 'preview';
    previewCode?: string;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (step !== 'code' || !expiresAtMs) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000));
      setSecondsLeft(remaining);
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [step, expiresAtMs]);

  const handleRequestCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    const trimmed = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
      setError('Please enter your registered email address.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({ email: trimmed }),
        },
        false,
      );
      let data: {
        ok?: boolean;
        delivery?: 'email' | 'preview';
        expiresInSeconds?: number;
        expiresAt?: string;
        previewCode?: string;
        error?: string;
      } = {};
      try {
        data = (await res.json()) as typeof data;
      } catch {
        data = {};
      }

      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not send reset code. Please verify your email.');
        return;
      }

      const targetExpiry = data.expiresAt
        ? Date.parse(data.expiresAt)
        : Date.now() + (data.expiresInSeconds ?? 120) * 1000;
      setEmail(trimmed);
      setCode('');
      setExpiresAtMs(Number.isFinite(targetExpiry) ? targetExpiry : Date.now() + 120_000);
      setSecondsLeft(120);
      setDeliveryInfo({
        delivery: data.delivery === 'email' ? 'email' : 'preview',
        previewCode: data.previewCode,
      });
      setStep('code');
      showToast(
        data.delivery === 'email'
          ? 'Verification code sent to your email (valid for 2 minutes).'
          : '2-minute verification code generated.',
      );
    } catch {
      setError('Network error while sending reset code. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (secondsLeft <= 0) {
      setError('The 2-minute verification window has expired. Please request a new code.');
      return;
    }
    const cleanCode = code.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      setError('Enter the 6-digit verification code sent to your email.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch(
        '/api/auth/verify-reset-code',
        {
          method: 'POST',
          body: JSON.stringify({ email, code: cleanCode }),
        },
        false,
      );
      let data: { ok?: boolean; resetToken?: string; error?: string } = {};
      try {
        data = (await res.json()) as typeof data;
      } catch {
        data = {};
      }
      if (!res.ok || !data.ok || !data.resetToken) {
        setError(data.error || 'Verification failed. Please check the code and try again.');
        return;
      }

      setResetToken(data.resetToken);
      setStep('new-password');
      showToast('Code verified. Set your new password below.');
    } catch {
      setError('Network error while verifying code. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and Confirm Password do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch(
        '/api/auth/reset-password',
        {
          method: 'POST',
          body: JSON.stringify({
            email,
            resetToken,
            newPassword,
            confirmPassword,
          }),
        },
        false,
      );
      let data: { ok?: boolean; error?: string } = {};
      try {
        data = (await res.json()) as typeof data;
      } catch {
        data = {};
      }
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not update password. Please restart reset.');
        return;
      }

      setAuthPrefillIdentifier(email);
      setStep('done');
      showToast('Password reset successful!');
    } catch {
      setError('Network error while updating password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const stepIndex = step === 'email' ? 1 : step === 'code' ? 2 : 3;

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Verify your email with a 6-digit code within 2 minutes to set a new password."
    >
      {/* 3-step Progress Indicator */}
      <div className="grid grid-cols-3 gap-2" aria-label="Password reset steps">
        {[
          { num: 1, label: 'Email' },
          { num: 2, label: '2-Min Code' },
          { num: 3, label: 'New Password' },
        ].map((s) => {
          const active = stepIndex === s.num;
          const completed = stepIndex > s.num || step === 'done';
          return (
            <div
              key={s.num}
              className={`px-2.5 py-2 rounded-lg border text-center text-label-sm transition-colors ${
                completed
                  ? 'bg-success-container text-on-success-container border-success/40'
                  : active
                    ? 'bg-primary-container text-on-primary-container border-indigo/50'
                    : 'bg-surface-secondary text-on-surface-muted border-border'
              }`}
            >
              {s.num}. {s.label}
            </div>
          );
        })}
      </div>

      {/* Step 1: Enter Registered Email */}
      {step === 'email' && (
        <form onSubmit={(e) => void handleRequestCode(e)} className="flex flex-col gap-4" noValidate>
          <label className="flex flex-col gap-1.5">
            <span className="text-label-md text-on-surface">Registered Email Address</span>
            <div className="relative">
              <Mail
                className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="pl-9"
              />
            </div>
          </label>

          {error && (
            <div
              role="alert"
              className="inline-flex items-start gap-2 px-3 py-2.5 rounded-lg bg-error-container text-on-error-container border border-error/30 text-label-md"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <Button type="submit" variant="primary" loading={loading} className="w-full">
            {!loading && <Send className="w-4 h-4 shrink-0" aria-hidden="true" />}
            {loading ? 'Sending reset code...' : 'Send Reset Code'}
          </Button>
        </form>
      )}

      {/* Step 2: Enter 6-Digit Code Within 2 Minutes */}
      {step === 'code' && (
        <form onSubmit={(e) => void handleVerifyCode(e)} className="flex flex-col gap-4" noValidate>
          <div className="rounded-lg bg-surface-secondary border border-border p-3.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-label-sm text-on-surface-muted">Code sent to</div>
              <div className="font-mono text-mono-md text-on-surface truncate">{email}</div>
            </div>
            <Badge
              tone={secondsLeft === 0 ? 'error' : secondsLeft <= 30 ? 'warning' : 'secondary'}
            >
              <Clock className="w-3 h-3" aria-hidden="true" />
              <span className="tabular-nums">
                {secondsLeft === 0 ? 'Expired' : formatCountdown(secondsLeft)}
              </span>
            </Badge>
          </div>

          {deliveryInfo?.delivery === 'preview' && deliveryInfo.previewCode && (
            <div className="rounded-lg border border-indigo/40 bg-primary-container/50 p-3.5 text-label-md text-on-primary-container flex flex-col gap-1">
              <div className="font-semibold">Preview Email Inbox (SMTP secrets not configured)</div>
              <p className="text-label-sm text-on-surface-muted">
                Enter this 6-digit verification code within 2 minutes (configure{' '}
                <span className="font-mono text-on-surface">SMTP_HOST</span>,{' '}
                <span className="font-mono text-on-surface">SMTP_USER</span>, and{' '}
                <span className="font-mono text-on-surface">SMTP_PASS</span> in Settings &gt; Secrets
                for live email delivery):
              </p>
              <div className="font-mono text-headline-md tracking-[0.25em] text-on-surface mt-1">
                {deliveryInfo.previewCode}
              </div>
            </div>
          )}

          <label className="flex flex-col gap-1.5">
            <span className="text-label-md text-on-surface">Enter 6-Digit Verification Code</span>
            <div className="relative">
              <KeyRound
                className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="pl-9 font-mono tracking-[0.2em]"
              />
            </div>
          </label>

          {error && (
            <div
              role="alert"
              className="inline-flex items-start gap-2 px-3 py-2.5 rounded-lg bg-error-container text-on-error-container border border-error/30 text-label-md"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            loading={loading}
            disabled={secondsLeft <= 0}
            className="w-full"
          >
            {!loading && <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
            {secondsLeft <= 0 ? 'Code Expired — Request New Code' : 'Verify Code'}
          </Button>

          <div className="flex items-center justify-between text-label-md">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStep('email');
              }}
              className="text-on-surface-muted hover:text-on-surface cursor-pointer"
            >
              Change email
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleRequestCode()}
              className="text-on-primary-container font-medium hover:underline cursor-pointer disabled:opacity-60"
            >
              Resend code
            </button>
          </div>
        </form>
      )}

      {/* Step 3: Set New Password */}
      {step === 'new-password' && (
        <form onSubmit={(e) => void handleResetPassword(e)} className="flex flex-col gap-4" noValidate>
          <div className="rounded-lg bg-success-container/60 border border-success/40 px-3.5 py-2.5 text-label-md text-on-success-container flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Code verified for {email}. Set your new password below.</span>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-label-md text-on-surface">New Password</span>
            <div className="relative">
              <Lock
                className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                type={showNewPwd ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="pl-9 pr-10"
              />
              <button
                type="button"
                onClick={() => setShowNewPwd((v) => !v)}
                aria-label={showNewPwd ? 'Hide new password' : 'Show new password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-on-surface-muted hover:text-on-surface cursor-pointer"
              >
                {showNewPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-label-md text-on-surface">Confirm New Password</span>
            <div className="relative">
              <Lock
                className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                type={showConfirmPwd ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                className="pl-9 pr-10"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPwd((v) => !v)}
                aria-label={showConfirmPwd ? 'Hide confirm password' : 'Show confirm password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-on-surface-muted hover:text-on-surface cursor-pointer"
              >
                {showConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>

          {error && (
            <div
              role="alert"
              className="inline-flex items-start gap-2 px-3 py-2.5 rounded-lg bg-error-container text-on-error-container border border-error/30 text-label-md"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <Button type="submit" variant="primary" loading={loading} className="w-full">
            {loading ? 'Updating password...' : 'Set New Password'}
          </Button>
        </form>
      )}

      {/* Done State */}
      {step === 'done' && (
        <div className="flex flex-col gap-4">
          <div className="rounded-lg bg-success-container border border-success/40 p-4 text-body-md text-on-success-container flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-semibold">Password updated</div>
              <p className="text-label-md mt-0.5">
                Your password has been changed for <span className="font-mono">{email}</span>. You can
                now sign in with your new password.
              </p>
            </div>
          </div>

          <Button variant="primary" onClick={() => setRoute('signin')} className="w-full">
            Go to Sign In
          </Button>
        </div>
      )}

      <div className="pt-3 border-t border-border text-center text-body-md text-on-surface-muted">
        Remembered your password?{' '}
        <button
          type="button"
          onClick={() => setRoute('signin')}
          className="text-on-primary-container font-medium hover:underline cursor-pointer"
        >
          Back to Sign In
        </button>
      </div>
    </AuthLayout>
  );
}
