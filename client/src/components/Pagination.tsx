import { ChevronLeftIcon, ChevronRightIcon } from './icons';
import type { Pagination as PaginationData } from '../types/api';

export function Pagination({
  pagination,
  onPageChange,
}: {
  pagination: PaginationData;
  onPageChange: (page: number) => void;
}) {
  const { page, totalPages, total } = pagination;
  if (total === 0) return null;

  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-between gap-4 border-t border-border px-4 py-3 text-sm text-text-secondary"
    >
      <p>
        Page <span className="font-medium text-text">{page}</span> of{' '}
        <span className="font-medium text-text">{totalPages}</span>{' '}
        <span className="text-muted">({total.toLocaleString()} total)</span>
      </p>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
          className="flex h-11 w-11 items-center justify-center rounded-md border border-border-strong transition-colors hover:border-primary/50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-border-strong"
        >
          <ChevronLeftIcon />
        </button>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
          aria-label="Next page"
          className="flex h-11 w-11 items-center justify-center rounded-md border border-border-strong transition-colors hover:border-primary/50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-border-strong"
        >
          <ChevronRightIcon />
        </button>
      </div>
    </nav>
  );
}
