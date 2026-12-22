import { Link } from 'react-router-dom';
import { WarningIcon } from '../components/icons';

export function UnauthorizedPage() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-3 bg-bg px-4 text-center text-text">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-medium-soft text-medium">
        <WarningIcon className="h-6 w-6" />
      </span>
      <h1 className="font-display text-xl font-semibold">Access denied</h1>
      <p className="max-w-sm text-sm text-text-secondary">
        Your role doesn&apos;t have permission to view this page. If you believe this is a mistake,
        contact an administrator.
      </p>
      <Link to="/dashboard" className="mt-2 text-sm font-medium text-primary hover:underline">
        Return to dashboard
      </Link>
    </div>
  );
}
