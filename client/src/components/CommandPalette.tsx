import { useEffect, useMemo } from 'react';
import { Command } from 'cmdk';
import { AnimatePresence, motion } from 'framer-motion';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  ActivityIcon,
  BellIcon,
  ClipboardIcon,
  GridIcon,
  LogoutIcon,
  MoonIcon,
  SettingsIcon,
  ShieldIcon,
  SunIcon,
  SupportIcon,
  UsersIcon,
} from './icons';
import { useAuth } from '../lib/auth/useAuth';
import { canViewAuditLogs, canViewUsers } from '../lib/auth/permissions';
import { useTheme } from '../lib/theme/useTheme';

interface Action {
  id: string;
  label: string;
  group: 'Navigate' | 'Actions';
  icon: typeof GridIcon;
  run: () => void;
  keywords?: string;
}

/**
 * Scoped honestly to navigation and quick actions the app actually
 * supports — no fabricated full-text search across events/alerts, since
 * no such backend search-everything endpoint exists (see docs — real
 * per-resource filtering lives on each list page instead).
 */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onOpenChange(!open);
      }
      if (event.key === 'Escape' && open) {
        onOpenChange(false);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onOpenChange]);

  const actions = useMemo<Action[]>(() => {
    const nav: Action[] = [
      {
        id: 'dashboard',
        label: 'Go to Dashboard',
        group: 'Navigate',
        icon: GridIcon,
        run: () => navigate('/dashboard'),
      },
      {
        id: 'events',
        label: 'Go to Security Events',
        group: 'Navigate',
        icon: ShieldIcon,
        run: () => navigate('/events'),
      },
      {
        id: 'alerts',
        label: 'Go to Alerts',
        group: 'Navigate',
        icon: BellIcon,
        run: () => navigate('/alerts'),
      },
      {
        id: 'incidents',
        label: 'Go to Incidents',
        group: 'Navigate',
        icon: ActivityIcon,
        run: () => navigate('/incidents'),
      },
    ];
    if (canViewAuditLogs(user?.role)) {
      nav.push({
        id: 'audit',
        label: 'Go to Audit Logs',
        group: 'Navigate',
        icon: ClipboardIcon,
        run: () => navigate('/audit-logs'),
      });
    }
    if (canViewUsers(user?.role)) {
      nav.push({
        id: 'users',
        label: 'Go to Users',
        group: 'Navigate',
        icon: UsersIcon,
        run: () => navigate('/users'),
      });
    }
    nav.push({
      id: 'settings',
      label: 'Go to Settings',
      group: 'Navigate',
      icon: SettingsIcon,
      run: () => navigate('/settings'),
    });
    nav.push({
      id: 'support',
      label: 'Go to Support',
      group: 'Navigate',
      icon: SupportIcon,
      run: () => navigate('/support'),
    });

    const actionItems: Action[] = [
      {
        id: 'theme',
        label: theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
        group: 'Actions',
        icon: theme === 'dark' ? SunIcon : MoonIcon,
        run: toggleTheme,
        keywords: 'theme appearance dark light',
      },
      {
        id: 'logout',
        label: 'Log out',
        group: 'Actions',
        icon: LogoutIcon,
        run: () => void logout(),
        keywords: 'sign out',
      },
    ];

    return [...nav, ...actionItems];
  }, [navigate, user?.role, theme, toggleTheme, logout]);

  function runAction(action: Action) {
    onOpenChange(false);
    action.run();
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[100] flex items-start justify-center px-4 pt-[12vh]">
          <motion.button
            aria-label="Close command menu"
            className="absolute inset-0 bg-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={() => onOpenChange(false)}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -4 }}
            transition={{ duration: 0.15 }}
            className="relative w-full max-w-lg overflow-hidden rounded-xl border border-border bg-surface-elevated shadow-lg"
          >
            <Command label="Command menu" shouldFilter loop className="flex flex-col">
              <div className="flex items-center gap-2 border-b border-border px-4">
                <Command.Input
                  autoFocus
                  placeholder="Search actions and pages…"
                  className="w-full bg-transparent py-3.5 text-sm text-text outline-none placeholder:text-muted"
                />
                <kbd className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted">
                  ESC
                </kbd>
              </div>
              <Command.List className="max-h-80 overflow-y-auto p-2">
                <Command.Empty className="px-3 py-8 text-center text-sm text-muted">
                  No matching actions.
                </Command.Empty>
                <Command.Group
                  heading="Navigate"
                  className="px-2 py-1 text-xs font-medium uppercase tracking-wide text-muted [&_[cmdk-group-items]]:mt-1"
                >
                  {actions
                    .filter((a) => a.group === 'Navigate')
                    .map((action) => (
                      <Command.Item
                        key={action.id}
                        value={`${action.label} ${action.keywords ?? ''}`}
                        onSelect={() => runAction(action)}
                        className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-text-secondary aria-selected:bg-primary-soft aria-selected:text-primary"
                      >
                        <action.icon className="h-4 w-4" />
                        {action.label}
                      </Command.Item>
                    ))}
                </Command.Group>
                <Command.Group
                  heading="Actions"
                  className="px-2 py-1 text-xs font-medium uppercase tracking-wide text-muted [&_[cmdk-group-items]]:mt-1"
                >
                  {actions
                    .filter((a) => a.group === 'Actions')
                    .map((action) => (
                      <Command.Item
                        key={action.id}
                        value={`${action.label} ${action.keywords ?? ''}`}
                        onSelect={() => runAction(action)}
                        className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-text-secondary aria-selected:bg-primary-soft aria-selected:text-primary"
                      >
                        <action.icon className="h-4 w-4" />
                        {action.label}
                      </Command.Item>
                    ))}
                </Command.Group>
              </Command.List>
            </Command>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
