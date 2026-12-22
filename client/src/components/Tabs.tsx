import { useId, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';

export interface TabDef {
  id: string;
  label: string;
  content: ReactNode;
  badge?: number;
}

/** A minimal, accessible tab set (roving tablist, arrow-key navigation) —
 *  used where a detail page has genuinely distinct views of the same
 *  resource (Incident Detail's Overview/Related Alerts/Investigation
 *  Notes/Audit Log), not as decoration. */
export function Tabs({ tabs, defaultTabId }: { tabs: TabDef[]; defaultTabId?: string }) {
  const [activeId, setActiveId] = useState(defaultTabId ?? tabs[0]?.id);
  const baseId = useId();
  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeId),
  );

  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const nextIndex = (activeIndex + delta + tabs.length) % tabs.length;
    setActiveId(tabs[nextIndex].id);
    document.getElementById(`${baseId}-tab-${tabs[nextIndex].id}`)?.focus();
  }

  return (
    <div>
      <div
        role="tablist"
        aria-label="Incident sections"
        className="flex gap-1 border-b border-border"
        onKeyDown={handleKeyDown}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeId;
          return (
            <button
              key={tab.id}
              id={`${baseId}-tab-${tab.id}`}
              role="tab"
              aria-selected={isActive}
              aria-controls={`${baseId}-panel-${tab.id}`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => setActiveId(tab.id)}
              className={`relative flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-medium transition-colors ${
                isActive ? 'text-primary' : 'text-text-secondary hover:text-text'
              }`}
            >
              {tab.label}
              {typeof tab.badge === 'number' && tab.badge > 0 && (
                <span className="rounded-full bg-border/60 px-1.5 py-0.5 text-[10px] font-semibold text-text-secondary">
                  {tab.badge}
                </span>
              )}
              {isActive && (
                <motion.span
                  layoutId={`${baseId}-underline`}
                  className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-primary"
                />
              )}
            </button>
          );
        })}
      </div>
      {tabs.map(
        (tab) =>
          tab.id === activeId && (
            <div
              key={tab.id}
              id={`${baseId}-panel-${tab.id}`}
              role="tabpanel"
              aria-labelledby={`${baseId}-tab-${tab.id}`}
              className="pt-5"
            >
              {tab.content}
            </div>
          ),
      )}
    </div>
  );
}
