import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth/useAuth';
import type { Role } from '../types/api';

/**
 * UI/navigation convenience only — deciding whether to render a page at
 * all. The backend re-enforces every one of these role checks
 * independently (see docs/architecture.md's RBAC matrix) and is what
 * actually protects the data; this just avoids showing a VIEWER a page
 * that would only ever 403 anyway.
 */
export function RoleRoute({ allow }: { allow: Role[] }) {
  const { user } = useAuth();

  if (!user || !allow.includes(user.role)) {
    return <Navigate to="/unauthorized" replace />;
  }

  return <Outlet />;
}
