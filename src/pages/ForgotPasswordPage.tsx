import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { AuthLayout } from '../components/AuthLayout';
import { Button, Input } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';
import { apiFetch } from '../lib/apiClient';

type ResetStep = 'email' | 'code' | 'new-password' | 'done';

const OTP_LENGTH = 6;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function maskEmailFallback(raw: string): string {
  const clean = raw.trim().toLowerCase();
  const [local, domain] = clean.split('@');
  if (!local || !domain) return '***';
  if (local.length <= 2) return `${local[0]}*@${domain}`;
  return `${local[0]}${'*'.repeat(Math.min(local.length - 2, 4))}${local[local.length - 1]}@${domain}`;
}

interface PasswordRequirement {
  id: string;
  label: string;
  met: boolean;
}

function evaluatePassword(pw: string): {
  requirements: PasswordRequirement[];
  score: number;
  label: string;
  allMet: boolean;
} {
  const requirements: PasswordRequirement[] = [
    { id: 'length', label: 'At least 8 characters', met: pw.length >= 8 },
    { id: 'upper', label: 'One uppercase letter (A-Z)', met: /[A-Z]/.test(pw) },
    { id: 'lower', label: 'One lowercase letter (a-z)', met: /[a-z]/.test(pw) },
    { id: 'digit', label: 'One number (0-9)', met: /\d/.test(pw) },
    { id: 'special', label: 'One special character (!@#$%)', met: /[^A-Za-z0-9]/.test(pw) },
  ];
  const score = requirements.filter((r) => r.met).length;
  const label =
    pw.length === 0
      ? ''
      : score <= 2
        ? 'Weak'
        : score === 3
          ? 'Fair'
          : score === 4
            ? 'Good'
            : 'Strong';
  return { requirements, score, label, allMet: score === requirements.length };
}

export function ForgotPasswordPage() {
  const { authPrefillIdentifier, setAuthPrefillIdentifier, setRoute, showToast } = useWorkspace();

  const [step, setStep] = useState<ResetStep>('email');
  const [email, setEmail] = useState(
    authPrefillIdentifier.includes('@') ? authPrefillIdentifier : '',
  );
  const [maskedEmail, setMaskedEmail] = useState('');
  const [otpDigits, setOtpDigits] = useState<string[]>(() => Array(OTP_LENGTH).fill(''));
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);

  const [codeRequested, setCodeRequested] = useState(false);

  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const verifyingRef = useRef(false);

  // Guard Step 2 behind a confirmed backend response and Step 3 behind a backend-issued resetToken.
  const activeStep: ResetStep =
    step === 'new-password' && !resetToken
      ? 'email'
      : step === 'code' && !codeRequested
        ? 'email'
        : step;

  useEffect(() => {
    if (activeStep === 'code') {
      window.setTimeout(() => otpInputRefs.current[0]?.focus(), 50);
    }
  }, [activeStep]);

  const passwordMeta = useMemo(() => evaluatePassword(newPassword), [newPassword]);
  const otpValue = otpDigits.join('');

  const handleRequestCode = async (e?: React.FormEvent, isResend = false) => {
    if (e) e.preventDefault();
    setError(null);
    setDeliveryError(null);
    setNotice(null);

    const trimmed = email.trim().toLowerCase();
    if (!EMAIL_RE.test(trimmed)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (isResend) {
      setResending(true);
    } else {
      setLoading(true);
    }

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
        message?: string;
        maskedEmail?: string;
        expiresInSeconds?: number;
        resendCooldownSeconds?: number;
        expiresAt?: string;
        retryAfterSeconds?: number;
        error?: string;
      } = {};
      try {
        data = (await res.json()) as typeof data;
      } catch {
        data = {};
      }

      if (!res.ok || !data.ok) {
        const message =
          data.error ||
          'We could not send the verification email right now. Please try again later.';
        if (isResend) {
          setDeliveryError(message);
        } else {
          setDeliveryError(message);
          setCodeRequested(false);
        }
        return;
      }

      setEmail(trimmed);
      setMaskedEmail(data.maskedEmail || maskEmailFallback(trimmed));
      setOtpDigits(Array(OTP_LENGTH).fill(''));
      setResetToken('');
      setCodeRequested(true);
      setStep('code');
      setNotice(
        isResend
          ? 'If an account exists for that email address, a new 6-digit verification code has been sent. Any previous code is no longer valid.'
          : data.message ||
              'If an account exists for that email address, a 6-digit verification code has been sent.',
      );
      showToast('Verification code requested.');
      window.setTimeout(() => otpInputRefs.current[0]?.focus(), 60);
    } catch {
      const msg = 'Unable to reach the server. Please check your connection and try again.';
      if (isResend) {
        setDeliveryError(msg);
      } else {
        setDeliveryError(msg);
        setCodeRequested(false);
      }
    } finally {
      setLoading(false);
      setResending(false);
    }
  };

  const handleOtpDigitChange = (index: number, rawValue: string) => {
    setError(null);
    const digitsOnly = rawValue.replace(/\D/g, '');
    if (!digitsOnly) {
      setOtpDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }

    if (digitsOnly.length > 1) {
      const sliced = digitsOnly.slice(0, OTP_LENGTH);
      setOtpDigits((prev) => {
        const next = [...prev];
        for (let i = 0; i < OTP_LENGTH; i += 1) {
          next[i] = sliced[i] ?? (i < index ? prev[i] : '');
        }
        return next;
      });
      const focusIdx = Math.min(sliced.length, OTP_LENGTH - 1);
      otpInputRefs.current[focusIdx]?.focus();
      return;
    }

    setOtpDigits((prev) => {
      const next = [...prev];
      next[index] = digitsOnly;
      return next;
    });
    if (index < OTP_LENGTH - 1) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (!otpDigits[index] && index > 0) {
        e.preventDefault();
        setOtpDigits((prev) => {
          const next = [...prev];
          next[index - 1] = '';
          return next;
        });
        otpInputRefs.current[index - 1]?.focus();
      }
      return;
    }
    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      e.preventDefault();
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH);
    if (!pasted) return;
    e.preventDefault();
    setError(null);
    const next = Array(OTP_LENGTH).fill('');
    for (let i = 0; i < pasted.length; i += 1) {
      next[i] = pasted[i];
    }
    setOtpDigits(next);
    const focusIdx = Math.min(pasted.length, OTP_LENGTH - 1);
    otpInputRefs.current[focusIdx]?.focus();
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyingRef.current) return;
    setError(null);
    setNotice(null);

    if (!/^\d{6}$/.test(otpValue)) {
      setError('Please enter all 6 digits of your verification code.');
      return;
    }

    verifyingRef.current = true;
    setLoading(true);
    try {
      const res = await apiFetch(
        '/api/auth/verify-reset-code',
        {
          method: 'POST',
          body: JSON.stringify({ email, code: otpValue }),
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
        setError(data.error || 'Verification failed. Please check your code and try again.');
        return;
      }

      setResetToken(data.resetToken);
      setOtpDigits(Array(OTP_LENGTH).fill(''));
      setStep('new-password');
      showToast('Code verified. Create your new password.');
    } catch {
      setError('Unable to reach the server. Please check your connection and try again.');
    } finally {
      verifyingRef.current = false;
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!resetToken) {
      setStep('email');
      setError('Your password reset session is no longer valid. Please restart.');
      return;
    }
    if (!passwordMeta.allMet) {
      const missing = passwordMeta.requirements.find((r) => !r.met);
      setError(
        missing
          ? `Password requirement missing: ${missing.label}.`
          : 'Choose a stronger password.',
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirm password do not match.');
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
      let data: { ok?: boolean; message?: string; error?: string } = {};
      try {
        data = (await res.json()) as typeof data;
      } catch {
        data = {};
      }
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not update your password. Please request a new code.');
        return;
      }

      setAuthPrefillIdentifier(email);
      setResetToken('');
      setNewPassword('');
      setConfirmPassword('');
      setStep('done');
      showToast('Password updated successfully.');
    } catch {
      setError('Unable to reach the server. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const stepIndex = activeStep === 'email' ? 1 : activeStep === 'code' ? 2 : 3;

  const headingCopy =
    activeStep === 'email'
      ? {
          title: 'Reset your password',
          subtitle:
            "Enter your registered email address. We'll send you a verification code to securely reset your password.",
        }
      : activeStep === 'code'
        ? {
            title: 'Verify your email',
            subtitle: 'Enter the six-digit code sent to your email address.',
          }
        : activeStep === 'new-password'
          ? {
              title: 'Create a new password',
              subtitle: 'Choose a strong password to protect your DataPilot AI account.',
            }
          : {
              title: 'Password updated successfully',
              subtitle:
                'Your password has been changed. You can now sign in with your new password.',
            };

  const strengthBarColor =
    passwordMeta.score <= 2
      ? 'bg-error'
      : passwordMeta.score === 3
        ? 'bg-warning'
        : passwordMeta.score === 4
          ? 'bg-indigo'
          : 'bg-success';

  const strengthTextColor =
    passwordMeta.score <= 2
      ? 'text-on-error-container'
      : passwordMeta.score === 3
        ? 'text-on-warning-container'
        : passwordMeta.score === 4
          ? 'text-on-primary-container'
          : 'text-on-success-container';

  return (
    <AuthLayout title={headingCopy.title} subtitle={headingCopy.subtitle}>
      {/* 3-Step Progress Indicator */}
      <ol className="grid grid-cols-3 gap-2" aria-label="Password reset progress">
        {[
          { num: 1, label: 'Email' },
          { num: 2, label: 'Verify' },
          { num: 3, label: 'Password' },
        ].map((item) => {
          const isActive = activeStep !== 'done' && stepIndex === item.num;
          const isDone = activeStep === 'done' || stepIndex > item.num;
          return (
            <li
              key={item.num}
              className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border text-label-sm transition-colors ${
                isDone
                  ? 'bg-success-container border-success/30 text-on-success-container'
                  : isActive
                    ? 'bg-primary-container border-indigo/40 text-on-primary-container'
                    : 'bg-surface-secondary border-border text-on-surface-muted'
              }`}
            >
              {isDone ? (
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <span className="tabular-nums">{item.num}.</span>
              )}
              <span className="truncate">{item.label}</span>
            </li>
          );
        })}
      </ol>

      {/* Step 1: Enter Email */}
      {activeStep === 'email' && (
        <form
          onSubmit={(e) => void handleRequestCode(e, false)}
          className="flex flex-col gap-4"
          noValidate
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-label-md text-on-surface">Email address</span>
            <div className="relative">
              <Mail
                className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                type="email"
                required
                autoFocus
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="you@company.com"
                className="pl-9"
              />
            </div>
          </label>

          {deliveryError && (
            <div
              role="alert"
              className="flex flex-col gap-2 px-3 py-2.5 rounded-lg bg-error-container text-on-error-container border border-error/30 text-label-md"
            >
              <div className="inline-flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{deliveryError}</span>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleRequestCode(undefined, false)}
                className="self-start inline-flex items-center gap-1.5 text-label-sm font-medium underline hover:opacity-80 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                Retry sending code
              </button>
            </div>
          )}

          {error && !deliveryError && (
            <div
              role="alert"
              className="inline-flex items-start gap-2 px-3 py-2.5 rounded-lg bg-error-container text-on-error-container border border-error/30 text-label-md"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <Button type="submit" variant="primary" loading={loading} className="w-full">
            {loading ? 'Sending verification code...' : 'Send verification code'}
          </Button>
        </form>
      )}

      {/* Step 2: Verify 6-Digit Email Code */}
      {activeStep === 'code' && (
        <form
          onSubmit={(e) => void handleVerifyCode(e)}
          className="flex flex-col gap-4"
          noValidate
        >
          <div className="rounded-lg bg-surface-secondary border border-border p-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-label-sm text-on-surface-muted">Destination</div>
              <div className="text-label-md font-mono text-on-surface truncate mt-0.5">
                {maskedEmail || maskEmailFallback(email)}
              </div>
            </div>
            <div className="inline-flex items-center px-2.5 py-1 rounded-lg border bg-primary-container border-indigo/30 text-on-primary-container text-label-sm shrink-0">
              Single-use
            </div>
          </div>

          {notice && !error && (
            <div className="px-3 py-2.5 rounded-lg bg-surface-secondary border border-border text-label-sm text-on-surface-muted leading-relaxed">
              {notice}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="otp-digit-0" className="text-label-md text-on-surface">
              6-digit verification code
            </label>
            <div className="grid grid-cols-6 gap-2">
              {otpDigits.map((digit, index) => (
                <input
                  key={index}
                  id={`otp-digit-${index}`}
                  ref={(el) => {
                    otpInputRefs.current[index] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  maxLength={OTP_LENGTH}
                  value={digit}
                  aria-label={`Verification digit ${index + 1}`}
                  onChange={(e) => handleOtpDigitChange(index, e.target.value)}
                  onKeyDown={(e) => handleOtpKeyDown(index, e)}
                  onPaste={handleOtpPaste}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full min-w-0 h-12 rounded-lg bg-surface-secondary border border-border text-center font-mono text-lg font-semibold text-on-surface focus:outline-none focus:border-indigo focus:ring-1 focus:ring-indigo transition"
                />
              ))}
            </div>
            <p className="text-label-sm text-on-surface-muted">
              Paste the full 6-digit code or type each digit. No expiration limit — stays valid until used or replaced.
            </p>
          </div>

          {deliveryError && (
            <div
              role="alert"
              className="flex flex-col gap-2 px-3 py-2.5 rounded-lg bg-error-container text-on-error-container border border-error/30 text-label-md"
            >
              <div className="inline-flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{deliveryError}</span>
              </div>
              <button
                type="button"
                disabled={resending}
                onClick={() => void handleRequestCode(undefined, true)}
                className="self-start inline-flex items-center gap-1.5 text-label-sm font-medium underline hover:opacity-80 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                {resending ? 'Sending...' : 'Retry sending code'}
              </button>
            </div>
          )}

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
            disabled={!codeRequested || otpValue.length !== OTP_LENGTH}
            className="w-full"
          >
            {loading ? 'Verifying code...' : 'Verify Code'}
          </Button>

          <div className="flex items-center justify-between gap-3 text-label-md">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setNotice(null);
                setCodeRequested(false);
                setStep('email');
              }}
              className="text-on-surface-muted hover:text-on-surface transition-colors cursor-pointer"
            >
              Change email
            </button>

            <button
              type="button"
              disabled={resending}
              onClick={() => void handleRequestCode(undefined, true)}
              className="inline-flex items-center gap-1.5 font-medium text-on-primary-container hover:underline disabled:text-on-surface-muted disabled:no-underline disabled:cursor-not-allowed cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{resending ? 'Sending...' : 'Resend Code'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Step 3: Set New Password */}
      {activeStep === 'new-password' && (
        <form
          onSubmit={(e) => void handleResetPassword(e)}
          className="flex flex-col gap-4"
          noValidate
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-label-md text-on-surface">New password</span>
            <div className="relative">
              <Lock
                className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                type={showNewPwd ? 'text' : 'password'}
                required
                autoFocus
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Create a strong password"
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

          {/* Strength Indicator */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-label-sm">
              <span className="text-on-surface-muted">Password strength</span>
              {passwordMeta.label && (
                <span className={`font-medium ${strengthTextColor}`}>{passwordMeta.label}</span>
              )}
            </div>
            <div className="grid grid-cols-5 gap-1.5" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((bar) => (
                <div
                  key={bar}
                  className={`h-1.5 rounded-full transition-colors ${
                    newPassword.length > 0 && passwordMeta.score >= bar
                      ? strengthBarColor
                      : 'bg-surface-secondary'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Requirements Checklist */}
          <ul className="rounded-lg bg-surface-secondary border border-border p-3 grid grid-cols-1 gap-1.5">
            {passwordMeta.requirements.map((req) => (
              <li
                key={req.id}
                className={`flex items-center gap-2 text-label-sm transition-colors ${
                  req.met ? 'text-on-success-container' : 'text-on-surface-muted'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full flex items-center justify-center border shrink-0 ${
                    req.met
                      ? 'bg-success-container border-success/40 text-on-success-container'
                      : 'border-border text-transparent'
                  }`}
                >
                  <Check className="w-2.5 h-2.5" aria-hidden="true" />
                </span>
                <span>{req.label}</span>
              </li>
            ))}
          </ul>

          <label className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-label-md text-on-surface">Confirm password</span>
              {confirmPassword.length > 0 && newPassword === confirmPassword && (
                <span className="inline-flex items-center gap-1 text-label-sm text-on-success-container">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Matches
                </span>
              )}
            </div>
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
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (error) setError(null);
                }}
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
            {loading ? 'Updating password...' : 'Update Password'}
          </Button>
        </form>
      )}

      {/* Done Screen */}
      {activeStep === 'done' && (
        <div className="flex flex-col gap-4">
          <div className="rounded-lg bg-success-container border border-success/30 text-on-success-container p-3.5 flex items-start gap-2.5 text-label-md">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              All previous sessions have been signed out for security. Sign in with your new
              password to access DataPilot AI.
            </span>
          </div>

          <Button variant="primary" onClick={() => setRoute('signin')} className="w-full">
            Back to Sign In
          </Button>
        </div>
      )}

      {/* Footer Link */}
      {activeStep !== 'done' && (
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
      )}
    </AuthLayout>
  );
}
