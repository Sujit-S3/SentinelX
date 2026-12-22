import { SpinnerIcon } from './icons';

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 py-12 text-sm text-text-secondary"
    >
      <SpinnerIcon className="text-primary" />
      <span>{label}</span>
    </div>
  );
}
