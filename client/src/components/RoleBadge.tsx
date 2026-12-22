import type { Role } from '../types/api';

const ROLE_CONFIG: Record<Role, { text: string; bg: string; border: string }> = {
  ADMIN: { text: 'text-purple', bg: 'bg-purple-soft', border: 'border-purple/25' },
  ANALYST: { text: 'text-accent', bg: 'bg-accent-soft', border: 'border-accent/25' },
  VIEWER: { text: 'text-muted', bg: 'bg-border/30', border: 'border-border-strong' },
};

export function RoleBadge({ role, className = '' }: { role: Role; className?: string }) {
  const config = ROLE_CONFIG[role];
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${config.text} ${config.bg} ${config.border} ${className}`}
    >
      {role}
    </span>
  );
}
