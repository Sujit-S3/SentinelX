import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '../components/Button';
import { TextField } from '../components/form';
import { ApiError } from '../lib/api/errors';
import { useAuth } from '../lib/auth/useAuth';
import { registerSchema } from '../lib/validation/auth';

type FieldErrors = Partial<Record<'email' | 'password' | 'name', string>>;

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    const result = registerSchema.safeParse({ email, password, name });
    if (!result.success) {
      const flat = z.flattenError(result.error).fieldErrors;
      setFieldErrors({
        email: flat.email?.[0],
        password: flat.password?.[0],
        name: flat.name?.[0],
      });
      return;
    }
    setFieldErrors({});

    setIsSubmitting(true);
    try {
      await register(result.data);
      // Registration never establishes a session by itself (the backend
      // returns only the created user, no tokens) — route to login rather
      // than assuming an auto-login that doesn't exist.
      void navigate('/login', { replace: true, state: { registered: true } });
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to register. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4" noValidate>
      <div>
        <h1 className="font-display text-xl font-semibold text-text">Create an account</h1>
        <p className="mt-1 text-xs text-muted">
          New accounts start as a read-only Viewer. Ask an administrator to elevate access if
          needed.
        </p>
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
        label="Name"
        autoComplete="name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={fieldErrors.name}
        required
      />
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
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={fieldErrors.password}
        required
      />

      <Button type="submit" isLoading={isSubmitting} className="mt-2 w-full">
        Create account
      </Button>

      <p className="text-center text-sm text-text-secondary">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </form>
  );
}
