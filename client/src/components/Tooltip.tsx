import { useId, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

/** Used for the collapsed sidebar's icon-only nav items — the label is
 *  always present in the DOM as the accessible name (via the child's own
 *  text or aria-label), this only adds a visible hint on hover/focus. */
export function Tooltip({
  label,
  children,
  side = 'right',
}: {
  label: string;
  children: ReactNode;
  side?: 'right' | 'bottom';
}) {
  const [visible, setVisible] = useState(false);
  const id = useId();

  const positionClasses =
    side === 'right'
      ? 'left-full top-1/2 ml-2 -translate-y-1/2'
      : 'left-1/2 top-full mt-2 -translate-x-1/2';

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      {children}
      <AnimatePresence>
        {visible && (
          <motion.span
            id={id}
            role="tooltip"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.12 }}
            className={`pointer-events-none absolute z-50 whitespace-nowrap rounded-md border border-border bg-surface-elevated px-2 py-1 text-xs font-medium text-text shadow-md ${positionClasses}`}
          >
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}
