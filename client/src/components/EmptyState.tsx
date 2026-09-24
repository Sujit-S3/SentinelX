import type { ComponentType, ReactNode } from 'react';
import { InboxIcon, type IconProps } from './icons';

/** Used everywhere a query succeeds with zero rows — an explicit, honest
 *  message (e.g. "No security events detected") beats a blank screen and
 *  must never be replaced with fabricated placeholder data. */
export function EmptyState({
  message,
  action,
  icon: Icon = InboxIcon,
}: {
  message: string;
  action?: ReactNode;
  icon?: ComponentType<IconProps>;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
      <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-border/40 text-muted">
        <Icon className="h-5 w-5" />
      </span>
      <p className="max-w-xs text-sm text-text-secondary">{message}</p>
      {action}
    </div>
  );
}
