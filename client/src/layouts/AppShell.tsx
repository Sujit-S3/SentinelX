import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { CommandPalette } from '../components/CommandPalette';
import { Drawer } from '../components/Drawer';
import { Popover } from '../components/Popover';
import { Tooltip } from '../components/Tooltip';
import {
  ActivityIcon,
  BellIcon,
  ClipboardIcon,
  CommandIcon,
  GridIcon,
  LogoutIcon,
  MenuIcon,
  MoonIcon,
  PanelLeftIcon,
  SearchIcon,
  SettingsIcon,
  ShieldIcon,
  SunIcon,
  SupportIcon,
  UsersIcon,
  type IconProps,
} from '../components/icons';
import { useAuth } from '../lib/auth/useAuth';
import { canViewAuditLogs, canViewUsers } from '../lib/auth/permissions';
import { useTheme } from '../lib/theme/useTheme';
import { fadeIn } from '../lib/motion';
import type { Role } from '../types/api';

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<IconProps>;
  visible?: (role: Role) => boolean;
}

const PRIMARY_NAV: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: GridIcon },
  { to: '/events', label: 'Security Events', icon: ShieldIcon },
  { to: '/alerts', label: 'Alerts', icon: BellIcon },
  { to: '/incidents', label: 'Incidents', icon: ActivityIcon },
  { to: '/audit-logs', label: 'Audit Logs', icon: ClipboardIcon, visible: canViewAuditLogs },
  { to: '/users', label: 'Users', icon: UsersIcon, visible: canViewUsers },
];

const SECONDARY_NAV: NavItem[] = [
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
  { to: '/support', label: 'Support', icon: SupportIcon },
];

const SIDEBAR_STORAGE_KEY = 'sentinelx-sidebar-collapsed';

function getInitialCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[parts.length - 1]?.[0] ?? '')).toUpperCase();
}

function NavList({
  items,
  collapsed,
  onNavigate,
}: {
  items: NavItem[];
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const { user } = useAuth();
  return (
    <ul className="flex flex-col gap-0.5 px-3">
      {items
        .filter((item) => !item.visible || (user && item.visible(user.role)))
        .map((item) => {
          const link = (
            <NavLink
              to={item.to}
              onClick={onNavigate}
              aria-label={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors ${
                  collapsed ? 'justify-center' : ''
                } ${
                  isActive
                    ? 'bg-primary-soft text-primary'
                    : 'text-text-secondary hover:bg-surface-elevated hover:text-text'
                }`
              }
            >
              <item.icon className="h-[18px] w-[18px] shrink-0" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </NavLink>
          );
          return (
            <li key={item.to}>{collapsed ? <Tooltip label={item.label}>{link}</Tooltip> : link}</li>
          );
        })}
    </ul>
  );
}

function SidebarContent({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const { user, logout } = useAuth();

  return (
    <div className="flex h-full flex-col py-5">
      <div
        className={`mb-6 flex items-center gap-2.5 px-4 ${collapsed ? 'justify-center px-0' : ''}`}
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-on-primary">
          <ShieldIcon className="h-[18px] w-[18px]" />
        </span>
        {!collapsed && (
          <div className="min-w-0">
            <p className="truncate font-display text-sm font-semibold leading-tight text-text">
              SentinelX
            </p>
            <p className="truncate text-[11px] leading-tight text-muted">
              Threat Detection Platform
            </p>
          </div>
        )}
      </div>

      <nav aria-label="Main" className="flex-1 overflow-y-auto">
        <NavList items={PRIMARY_NAV} collapsed={collapsed} onNavigate={onNavigate} />
        <div className="my-3 border-t border-border" />
        <NavList items={SECONDARY_NAV} collapsed={collapsed} onNavigate={onNavigate} />
      </nav>

      {user && (
        <div
          className={`mt-3 border-t border-border px-3 pt-3 ${collapsed ? 'flex justify-center' : ''}`}
        >
          {collapsed ? (
            <Tooltip label={`${user.name} · ${user.role}`}>
              <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
                {initials(user.name)}
                <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-primary" />
              </span>
            </Tooltip>
          ) : (
            <div className="flex items-center gap-2.5 px-1">
              <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
                {initials(user.name)}
                <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-primary" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium leading-tight text-text">{user.name}</p>
                <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] leading-tight text-muted">
                  <span className="uppercase tracking-wide">{user.role}</span>
                  <span aria-hidden>·</span>
                  <span className="text-primary">Active</span>
                </p>
              </div>
              <button
                onClick={() => void logout()}
                aria-label="Log out"
                title="Log out"
                className="shrink-0 rounded-md p-2 text-text-secondary hover:bg-surface-elevated hover:text-critical"
              >
                <LogoutIcon />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AppShell() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const prefersReducedMotion = useReducedMotion();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(getInitialCollapsed);
  const [commandOpen, setCommandOpen] = useState(false);
  const [notificationsSeen, setNotificationsSeen] = useState(false);

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
  }, [collapsed]);

  const currentSectionLabel = useMemo(() => {
    const match = [...PRIMARY_NAV, ...SECONDARY_NAV].find(
      (item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`),
    );
    return match?.label ?? 'SentinelX';
  }, [location.pathname]);

  return (
    <div className="flex min-h-svh bg-bg text-text">
      <motion.aside
        animate={{ width: collapsed ? 76 : 248 }}
        transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="relative hidden shrink-0 border-r border-border bg-surface md:block"
      >
        <SidebarContent collapsed={collapsed} />
        <button
          onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-pressed={collapsed}
          className="absolute -right-3 top-7 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-surface text-text-secondary shadow-sm hover:text-text"
        >
          <PanelLeftIcon className="h-3.5 w-3.5" />
        </button>
      </motion.aside>

      <Drawer
        open={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        side="left"
        title="Navigation"
      >
        <SidebarContent collapsed={false} onNavigate={() => setMobileNavOpen(false)} />
      </Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-border bg-surface/80 px-4 py-3 backdrop-blur-sm md:px-6">
          <button
            aria-label="Open navigation"
            onClick={() => setMobileNavOpen(true)}
            className="rounded-md p-2 text-text-secondary hover:bg-surface-elevated md:hidden"
          >
            <MenuIcon />
          </button>

          <p className="text-sm font-medium text-text md:hidden">{currentSectionLabel}</p>

          <button
            onClick={() => setCommandOpen(true)}
            className="ml-auto hidden max-w-xs flex-1 items-center gap-2 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-sm text-muted transition-colors hover:border-primary/40 md:flex lg:max-w-sm"
          >
            <SearchIcon className="h-4 w-4 shrink-0" />
            <span className="truncate">Search events, alerts, incidents…</span>
            <kbd className="ml-auto flex shrink-0 items-center gap-0.5 rounded border border-border px-1.5 py-0.5 text-[10px]">
              <CommandIcon className="h-2.5 w-2.5" />K
            </kbd>
          </button>

          <div className="ml-auto flex items-center gap-1 md:ml-3">
            <button
              onClick={() => setCommandOpen(true)}
              aria-label="Search"
              className="rounded-md p-2 text-text-secondary hover:bg-surface-elevated hover:text-text md:hidden"
            >
              <SearchIcon />
            </button>

            <Popover
              label="Notifications"
              trigger={({ onClick }) => (
                <button
                  onClick={() => {
                    onClick();
                    setNotificationsSeen(true);
                  }}
                  aria-label="Notifications"
                  className="relative rounded-md p-2 text-text-secondary hover:bg-surface-elevated hover:text-text"
                >
                  <BellIcon />
                  {!notificationsSeen && (
                    <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-critical" />
                  )}
                </button>
              )}
            >
              {() => (
                <div className="px-4 py-6 text-center">
                  <p className="text-sm font-medium text-text">No notifications yet</p>
                  <p className="mt-1 text-xs text-muted">
                    SentinelX doesn&apos;t have a live notification feed yet — check Alerts and
                    Incidents directly.
                  </p>
                </div>
              )}
            </Popover>

            <button
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="rounded-md p-2 text-text-secondary hover:bg-surface-elevated hover:text-text"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={theme}
                  initial={{ opacity: 0, rotate: -60 }}
                  animate={{ opacity: 1, rotate: 0 }}
                  exit={{ opacity: 0, rotate: 60 }}
                  transition={{ duration: 0.15 }}
                  className="flex"
                >
                  {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
                </motion.span>
              </AnimatePresence>
            </button>

            {user && (
              <Popover
                label="Account menu"
                trigger={({ onClick }) => (
                  <button
                    onClick={onClick}
                    aria-label={`Account menu for ${user.name}`}
                    className="ml-1 flex h-8 w-8 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary hover:opacity-80"
                  >
                    {initials(user.name)}
                  </button>
                )}
              >
                {(close) => (
                  <div className="flex flex-col">
                    <div className="border-b border-border px-3.5 py-2.5">
                      <p className="truncate text-sm font-medium text-text">{user.name}</p>
                      <p className="truncate text-xs text-muted">{user.email}</p>
                    </div>
                    <NavLink
                      to="/settings"
                      onClick={close}
                      className="flex items-center gap-2 px-3.5 py-2 text-sm text-text-secondary hover:bg-surface hover:text-text"
                    >
                      <SettingsIcon className="h-4 w-4" /> Settings
                    </NavLink>
                    <NavLink
                      to="/support"
                      onClick={close}
                      className="flex items-center gap-2 px-3.5 py-2 text-sm text-text-secondary hover:bg-surface hover:text-text"
                    >
                      <SupportIcon className="h-4 w-4" /> Support
                    </NavLink>
                    <button
                      onClick={() => void logout()}
                      className="flex items-center gap-2 px-3.5 py-2 text-left text-sm text-critical hover:bg-surface"
                    >
                      <LogoutIcon className="h-4 w-4" /> Log out
                    </button>
                  </div>
                )}
              </Popover>
            )}
          </div>
        </header>

        <main className="min-w-0 flex-1 overflow-x-hidden px-4 py-6 md:px-8">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={location.pathname}
              variants={prefersReducedMotion ? undefined : fadeIn}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
    </div>
  );
}
