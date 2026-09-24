import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { LoadingState } from '../components/LoadingState';
import { useAuth } from '../lib/auth/useAuth';

/** Gates the entire authenticated app. `status === 'loading'` covers the
 *  session-restoration window on first load (see AuthContext) — rendering
 *  nothing/redirecting prematurely during that window would bounce an
 *  already-logged-in user to /login on every page refresh. */
export function ProtectedRoute() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <div className="flex min-h-svh items-center justify-center bg-bg">
        <LoadingState label="Checking your session…" />
      </div>
    );
  }

  if (status === 'unauthenticated') {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <Outlet />;
}

/** The inverse: login/register redirect an already-authenticated user
 *  away, rather than letting them re-submit credentials for no reason. */
export function PublicOnlyRoute() {
  const { status } = useAuth();

  if (status === 'loading') {
    return (
      <div className="flex min-h-svh items-center justify-center bg-bg">
        <LoadingState label="Loading…" />
      </div>
    );
  }

  if (status === 'authenticated') {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}
