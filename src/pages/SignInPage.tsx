import { useEffect, useState } from 'react';
import { AlertCircle, Eye, EyeOff, Lock, LogIn, User } from 'lucide-react';
import { AuthLayout } from '../components/AuthLayout';
import { Button, Input } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';

export function SignInPage() {
  const {
    authPrefillIdentifier,
    setAuthPrefillIdentifier,
    signInWithCredentials,
    signIn,
    setRoute,
  } = useWorkspace();

  const [identifier, setIdentifier] = useState(authPrefillIdentifier);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authPrefillIdentifier && !identifier) {
      setIdentifier(authPrefillIdentifier);
    }
  }, [authPrefillIdentifier, identifier]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!identifier.trim() || !password) {
      setError('Enter your registered username or email and password.');
      return;
    }

    setSubmitting(true);
    const result = await signInWithCredentials(identifier.trim(), password);
    setSubmitting(false);

    if (!result.ok) {
      setError(result.error || 'Invalid username/email or password.');
    }
  };

  return (
    <AuthLayout
      title="Sign in to DataPilot AI"
      subtitle="Enter your registered username or email and password to access your workspace."
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4" noValidate>
        <label className="flex flex-col gap-1.5">
          <span className="text-label-md text-on-surface">Username or Email</span>
          <div className="relative">
            <User
              className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <Input
              type="text"
              required
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="username or you@company.com"
              className="pl-9"
            />
          </div>
        </label>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="signin-password" className="text-label-md text-on-surface">
              Password
            </label>
            <button
              type="button"
              onClick={() => {
                if (identifier.includes('@')) setAuthPrefillIdentifier(identifier.trim());
                setRoute('forgot-password');
              }}
              className="text-label-md text-on-primary-container hover:underline cursor-pointer"
            >
              Forgot password?
            </button>
          </div>
          <div className="relative">
            <Lock
              className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <Input
              id="signin-password"
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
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
        </div>

        {error && (
          <div
            role="alert"
            className="inline-flex items-start gap-2 px-3 py-2.5 rounded-lg bg-error-container text-on-error-container border border-error/30 text-label-md"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <Button type="submit" variant="primary" loading={submitting} className="w-full">
          {!submitting && <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />}
          {submitting ? 'Signing in...' : 'Sign In'}
        </Button>
      </form>

      <div className="relative flex items-center py-1">
        <div className="flex-1 border-t border-border" />
        <span className="px-3 text-label-sm text-on-surface-muted">or continue with</span>
        <div className="flex-1 border-t border-border" />
      </div>

      <Button variant="secondary" onClick={() => void signIn()} className="w-full">
        Sign in with Google
      </Button>

      <div className="pt-3 border-t border-border text-center text-body-md text-on-surface-muted">
        Don&apos;t have an account?{' '}
        <button
          type="button"
          onClick={() => setRoute('signup')}
          className="text-on-primary-container font-medium hover:underline cursor-pointer"
        >
          Sign up
        </button>
      </div>
    </AuthLayout>
  );
}
