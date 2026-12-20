import { useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Lock, Mail, Phone, User, UserPlus } from 'lucide-react';
import { AuthLayout } from '../components/AuthLayout';
import { Button, Input } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';
import { apiFetch } from '../lib/apiClient';

export function SignUpPage() {
  const { setRoute, setAuthPrefillIdentifier, showToast } = useWorkspace();

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedUsername = username.trim();
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedPhone = phone.trim();

    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(trimmedUsername)) {
      setError('Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (trimmedPhone.replace(/\D/g, '').length < 7) {
      setError('Please enter a valid phone number (at least 7 digits).');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch(
        '/api/auth/signup',
        {
          method: 'POST',
          body: JSON.stringify({
            username: trimmedUsername,
            email: trimmedEmail,
            phone: trimmedPhone,
            password,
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
        setError(data.error || 'Could not create account. Please check your details.');
        return;
      }

      setAuthPrefillIdentifier(trimmedUsername);
      showToast('Account created! Sign in with your username or email.');
      setRoute('signin');
    } catch {
      setError('Network error while creating your account. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Register with your username, email, and phone to save datasets, analyses, and PDF reports."
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5" noValidate>
        <label className="flex flex-col gap-1.5">
          <span className="text-label-md text-on-surface">
            Username <span className="text-error">*</span>
          </span>
          <div className="relative">
            <User
              className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <Input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g., muzammil_bi"
              className="pl-9"
            />
          </div>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-label-md text-on-surface">
            Email <span className="text-error">*</span>
          </span>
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

        <label className="flex flex-col gap-1.5">
          <span className="text-label-md text-on-surface">
            Phone <span className="text-error">*</span>
          </span>
          <div className="relative">
            <Phone
              className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <Input
              type="tel"
              required
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+92 300 1234567"
              className="pl-9"
            />
          </div>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-label-md text-on-surface">
            Password <span className="text-error">*</span>
          </span>
          <div className="relative">
            <Lock
              className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <Input
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="pl-9 pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-on-surface-muted hover:text-on-surface cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </label>

        <label className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-label-md text-on-surface">
              Confirm Password <span className="text-error">*</span>
            </span>
            {passwordsMatch && (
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
              type={showConfirm ? 'text' : 'password'}
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your password"
              className="pl-9 pr-10"
            />
            <button
              type="button"
              onClick={() => setShowConfirm((v) => !v)}
              aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-on-surface-muted hover:text-on-surface cursor-pointer"
            >
              {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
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

        <Button type="submit" variant="primary" loading={submitting} className="w-full mt-1">
          {!submitting && <UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />}
          {submitting ? 'Creating account...' : 'Create Account'}
        </Button>
      </form>

      <div className="pt-3 border-t border-border text-center text-body-md text-on-surface-muted">
        Already have an account?{' '}
        <button
          type="button"
          onClick={() => setRoute('signin')}
          className="text-on-primary-container font-medium hover:underline cursor-pointer"
        >
          Sign in
        </button>
      </div>
    </AuthLayout>
  );
}
