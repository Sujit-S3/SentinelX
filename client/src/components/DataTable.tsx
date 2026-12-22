import type { ReactNode } from 'react';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  className?: string;
  /** Sticky first-column strategy for narrow viewports — see docs' Phase
   *  10 responsive spec: rather than collapsing tables into cards
   *  per-page, the identifying column (severity/title/actor) stays
   *  pinned while the rest scrolls horizontally underneath it. */
  sticky?: boolean;
}

interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  onRowActivate?: (row: T) => void;
}

/** A clickable row keeps native `<tr>` semantics (valid table structure,
 *  correct screen-reader table navigation) and is additionally focusable
 *  and Enter/Space-operable — not a `role` override, which would break
 *  table-mode navigation in most screen readers. */
export function DataTable<T>({ columns, rows, getRowKey, onRowActivate }: DataTableProps<T>) {
  return (
    // tabIndex + role/aria-label: this wrapper is the thing that actually
    // scrolls horizontally on a table wider than its container (see
    // sticky-first-column comment above) — without them it's reachable by
    // mouse/touch drag only, never by keyboard, failing WCAG 2.1.1 (axe's
    // scrollable-region-focusable rule; only reproduces on a table wide
    // enough to actually overflow, but the fix belongs here once for every
    // DataTable instance, not per page).
    <div
      className="scrollbar-thin overflow-x-auto"
      tabIndex={0}
      role="region"
      aria-label="Scrollable table content"
    >
      <table className="w-full min-w-[560px] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={`sticky top-0 z-10 bg-surface px-3 py-2.5 font-medium ${col.sticky ? 'left-0 z-20' : ''} ${col.className ?? ''}`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={getRowKey(row)}
              onClick={onRowActivate ? () => onRowActivate(row) : undefined}
              tabIndex={onRowActivate ? 0 : undefined}
              onKeyDown={
                onRowActivate
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onRowActivate(row);
                      }
                    }
                  : undefined
              }
              className={`group border-b border-border/60 transition-colors ${
                onRowActivate
                  ? 'cursor-pointer hover:bg-surface-elevated focus-visible:bg-surface-elevated'
                  : ''
              }`}
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`px-3 py-3 ${col.sticky ? 'sticky left-0 z-[5] bg-surface group-hover:bg-surface-elevated' : ''} ${col.className ?? ''}`}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
