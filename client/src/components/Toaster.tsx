import { useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { createPortal } from 'react-dom';
import { CheckIcon, CloseIcon, InfoIcon, WarningIcon } from './icons';
import { dismissToast, getToasts, subscribeToasts, type ToastVariant } from '../lib/toast/store';

const VARIANT_STYLES: Record<ToastVariant, { icon: typeof CheckIcon; classes: string }> = {
  success: { icon: CheckIcon, classes: 'border-primary/30 bg-primary-soft text-primary' },
  error: { icon: WarningIcon, classes: 'border-critical/30 bg-critical-soft text-critical' },
  info: { icon: InfoIcon, classes: 'border-accent/30 bg-accent-soft text-accent' },
};

export function Toaster() {
  const toasts = useSyncExternalStore(subscribeToasts, getToasts, getToasts);

  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[200] flex flex-col items-center gap-2 px-4 sm:bottom-6 sm:items-end sm:px-6">
      <AnimatePresence>
        {toasts.map((item) => {
          const { icon: Icon, classes } = VARIANT_STYLES[item.variant];
          return (
            <motion.div
              key={item.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
              transition={{ duration: 0.2 }}
              role="status"
              className={`pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm shadow-lg backdrop-blur-sm ${classes}`}
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0" />
              <p className="flex-1 text-text">{item.message}</p>
              <button
                aria-label="Dismiss notification"
                onClick={() => dismissToast(item.id)}
                className="shrink-0 opacity-70 hover:opacity-100"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
