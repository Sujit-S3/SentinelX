import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { RoleBadge } from '../components/RoleBadge';
import { MoonIcon, SunIcon, UserCircleIcon } from '../components/icons';
import { useAuth } from '../lib/auth/useAuth';
import { useTheme } from '../lib/theme/useTheme';

/**
 * Deliberately minimal: the backend exposes no profile-update or
 * preferences endpoint (see docs/api.md), so this page only surfaces
 * genuine account data and the one true client-side preference
 * (appearance) — no fabricated settings toggles that don't do anything.
 */
export function SettingsPage() {
  const { user } = useAuth();
  const { theme, setTheme } = useTheme();

  return (
    <div>
      <PageHeader title="Settings" description="Account details and appearance preferences." />

      <div className="flex flex-col gap-4">
        <Card className="p-6">
          <h2 className="mb-4 font-display text-sm font-semibold text-text">Account</h2>
          {user && (
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-soft text-primary">
                <UserCircleIcon className="h-6 w-6" />
              </span>
              <div>
                <p className="font-medium text-text">{user.name}</p>
                <p className="text-sm text-muted">{user.email}</p>
              </div>
              <RoleBadge role={user.role} className="ml-auto" />
            </div>
          )}
          <p className="mt-4 text-xs text-muted">
            Profile details are managed by an administrator — there is no self-service edit endpoint
            yet.
          </p>
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 font-display text-sm font-semibold text-text">Appearance</h2>
          <div role="radiogroup" aria-label="Theme" className="flex gap-3">
            <button
              type="button"
              role="radio"
              aria-checked={theme === 'light'}
              onClick={() => setTheme('light')}
              className={`flex flex-1 flex-col items-center gap-2 rounded-lg border p-4 transition-colors ${
                theme === 'light'
                  ? 'border-primary/50 bg-primary-soft'
                  : 'border-border hover:border-border-strong'
              }`}
            >
              <SunIcon className="h-5 w-5 text-text" />
              <span className="text-sm font-medium text-text">Light</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={theme === 'dark'}
              onClick={() => setTheme('dark')}
              className={`flex flex-1 flex-col items-center gap-2 rounded-lg border p-4 transition-colors ${
                theme === 'dark'
                  ? 'border-primary/50 bg-primary-soft'
                  : 'border-border hover:border-border-strong'
              }`}
            >
              <MoonIcon className="h-5 w-5 text-text" />
              <span className="text-sm font-medium text-text">Dark</span>
            </button>
          </div>
        </Card>
      </div>
    </div>
  );
}
