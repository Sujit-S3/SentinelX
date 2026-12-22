import { Link } from 'react-router-dom';
import { InboxIcon } from '../components/icons';

export function NotFoundPage() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-3 bg-bg px-4 text-center text-text">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-border/40 text-muted">
        <InboxIcon className="h-6 w-6" />
      </span>
      <h1 className="font-display text-xl font-semibold">Page not found</h1>
      <p className="max-w-sm text-sm text-text-secondary">
        The page you&apos;re looking for doesn&apos;t exist or has moved.
      </p>
      <Link to="/dashboard" className="mt-2 text-sm font-medium text-primary hover:underline">
        Return to dashboard
      </Link>
    </div>
  );
}
