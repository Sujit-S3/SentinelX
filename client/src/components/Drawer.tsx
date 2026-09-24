import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { createPortal } from 'react-dom';
import { CloseIcon } from './icons';
import { slideInFromBottom, slideInFromLeft, slideInFromRight } from '../lib/motion';

const VARIANTS = { left: slideInFromLeft, right: slideInFromRight, bottom: slideInFromBottom };

const PANEL_POSITION = {
  left: 'inset-y-0 left-0 h-full w-full max-w-xs',
  right: 'inset-y-0 right-0 h-full w-full max-w-sm',
  bottom: 'inset-x-0 bottom-0 max-h-[85vh] w-full rounded-t-xl',
};

/**
 * Generic slide-over used for: mobile nav (left), the command palette's
 * backdrop pattern, mobile filter sheets (bottom), and full-screen mobile
 * detail panels (right) — one implementation so focus-trap/Escape/backdrop
 * behavior isn't reimplemented per usage.
 */
export function Drawer({
  open,
  onClose,
  side = 'right',
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  side?: 'left' | 'right' | 'bottom';
  title?: string;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [open, onClose]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50">
          <motion.button
            aria-label="Close"
            className="absolute inset-0 bg-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
          />
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            tabIndex={-1}
            variants={VARIANTS[side]}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={`absolute flex flex-col border-border bg-surface shadow-lg outline-none ${PANEL_POSITION[side]} ${side !== 'bottom' ? 'border-l' : 'border-t'}`}
          >
            {title && (
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <h2 className="text-sm font-semibold text-text">{title}</h2>
                <button
                  aria-label="Close"
                  onClick={onClose}
                  className="rounded-md p-1.5 text-text-secondary hover:bg-surface-elevated hover:text-text"
                >
                  <CloseIcon />
                </button>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
