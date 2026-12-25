import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '../components/Button';
import { TextField } from '../components/form';
import { ApiError } from '../lib/api/errors';
import { useAuth } from '../lib/auth/useAuth';
import { loginSchema } from '../lib/validation/auth';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    const result = loginSchema.safeParse({ email, password });
    if (!result.success) {
      const flat = z.flattenError(result.error).fieldErrors;
      setFieldErrors({ email: flat.email?.[0], password: flat.password?.[0] });
      return;
    }
    setFieldErrors({});

    setIsSubmitting(true);
    try {
      await login(result.data);
      const from = (location.state as { from?: { pathname: string; search: string } } | null)?.from;
      navigate(from ? `${from.pathname}${from.search}` : '/dashboard', { replace: true });
    } catch (err) {
      // Deliberately generic — matches the backend's own "Invalid email or
      // password" message, which never distinguishes account-not-found
      // from wrong-password from locked/inactive (see docs/api.md).
      setFormError(err instanceof ApiError ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4" noValidate>
      <div>
        <h1 className="font-display text-xl font-semibold text-text">Sign in</h1>
        <p className="mt-1 text-sm text-text-secondary">Access your SOC dashboard.</p>
      </div>

      {formError && (
        <p
          role="alert"
          className="rounded-md border border-high/25 bg-high-soft px-3 py-2 text-sm text-high"
        >
          {formError}
        </p>
      )}

      <TextField
        label="Email"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={fieldErrors.email}
        required
      />
      <TextField
        label="Password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={fieldErrors.password}
        required
      />

      <Button type="submit" isLoading={isSubmitting} className="mt-2 w-full">
        Sign in
      </Button>

      {import.meta.env.VITE_PUBLIC_REGISTRATION_ENABLED !== 'false' ? (
        <p className="text-center text-sm text-text-secondary">
          Need an account?{' '}
          <Link to="/register" className="font-medium text-primary hover:underline">
            Register
          </Link>
        </p>
      ) : (
        <p className="text-center text-sm text-text-secondary">
          Contact your administrator for account access.
        </p>
      )}
    </form>
  );
}
