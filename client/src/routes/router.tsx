import { lazy, Suspense, type ReactElement } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import { LoadingState } from '../components/LoadingState';
import { AppShell } from '../layouts/AppShell';
import { AuthLayout } from '../layouts/AuthLayout';
import { LoginPage } from '../pages/LoginPage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { RegisterPage } from '../pages/RegisterPage';
import { UnauthorizedPage } from '../pages/UnauthorizedPage';
import { ProtectedRoute, PublicOnlyRoute } from './ProtectedRoute';
import { RoleRoute } from './RoleRoute';

/**
 * Route-level code splitting for every major page — Phase 9 shipped a
 * single ~1.15MB bundle with no splitting. Auth pages (Login/Register) and
 * the app shell stay eagerly bundled since they're needed immediately on
 * first load either way; everything behind the authenticated shell loads
 * on demand instead.
 */
const DashboardPage = lazy(() =>
  import('../pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const EventsPage = lazy(() =>
  import('../pages/EventsPage').then((m) => ({ default: m.EventsPage })),
);
const EventDetailPage = lazy(() =>
  import('../pages/EventDetailPage').then((m) => ({ default: m.EventDetailPage })),
);
const AlertsPage = lazy(() =>
  import('../pages/AlertsPage').then((m) => ({ default: m.AlertsPage })),
);
const AlertDetailPage = lazy(() =>
  import('../pages/AlertDetailPage').then((m) => ({ default: m.AlertDetailPage })),
);
const IncidentsPage = lazy(() =>
  import('../pages/IncidentsPage').then((m) => ({ default: m.IncidentsPage })),
);
const IncidentDetailPage = lazy(() =>
  import('../pages/IncidentDetailPage').then((m) => ({ default: m.IncidentDetailPage })),
);
const AuditLogsPage = lazy(() =>
  import('../pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })),
);
const UsersPage = lazy(() => import('../pages/UsersPage').then((m) => ({ default: m.UsersPage })));
const UserDetailPage = lazy(() =>
  import('../pages/UserDetailPage').then((m) => ({ default: m.UserDetailPage })),
);
const SettingsPage = lazy(() =>
  import('../pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const SupportPage = lazy(() =>
  import('../pages/SupportPage').then((m) => ({ default: m.SupportPage })),
);

function lazyPage(element: ReactElement) {
  return <Suspense fallback={<LoadingState label="Loading page…" />}>{element}</Suspense>;
}

export const router = createBrowserRouter([
  {
    element: <PublicOnlyRoute />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          { path: '/login', element: <LoginPage /> },
          {
            path: '/register',
            element:
              import.meta.env.VITE_PUBLIC_REGISTRATION_ENABLED === 'false' ? (
                <Navigate to="/login" replace />
              ) : (
                <RegisterPage />
              ),
          },
        ],
      },
    ],
  },
  {
    element: <ProtectedRoute />,
    children: [
      {
        element: <AppShell />,
        children: [
          { index: true, element: <Navigate to="/dashboard" replace /> },
          { path: '/dashboard', element: lazyPage(<DashboardPage />) },
          { path: '/events', element: lazyPage(<EventsPage />) },
          { path: '/events/:id', element: lazyPage(<EventDetailPage />) },
          { path: '/alerts', element: lazyPage(<AlertsPage />) },
          { path: '/alerts/:id', element: lazyPage(<AlertDetailPage />) },
          { path: '/incidents', element: lazyPage(<IncidentsPage />) },
          { path: '/incidents/:id', element: lazyPage(<IncidentDetailPage />) },
          { path: '/settings', element: lazyPage(<SettingsPage />) },
          { path: '/support', element: lazyPage(<SupportPage />) },
          {
            element: <RoleRoute allow={['ADMIN']} />,
            children: [
              { path: '/audit-logs', element: lazyPage(<AuditLogsPage />) },
              { path: '/users', element: lazyPage(<UsersPage />) },
              { path: '/users/:id', element: lazyPage(<UserDetailPage />) },
            ],
          },
        ],
      },
    ],
  },
  { path: '/unauthorized', element: <UnauthorizedPage /> },
  { path: '*', element: <NotFoundPage /> },
]);
