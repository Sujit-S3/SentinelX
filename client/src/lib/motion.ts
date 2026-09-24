import type { Transition, Variants } from 'framer-motion';

/**
 * One shared vocabulary of motion so interactions feel consistent rather
 * than each component inventing its own timing. Framer Motion's
 * `useReducedMotion` (re-exported from 'framer-motion' directly, no
 * wrapper needed) is what components check before applying these —
 * see components that call `useReducedMotion()` and fall back to the
 * `reduced` variants below.
 */
export const TRANSITION_FAST: Transition = { duration: 0.15, ease: [0.16, 1, 0.3, 1] };
export const TRANSITION_BASE: Transition = { duration: 0.2, ease: [0.16, 1, 0.3, 1] };
export const TRANSITION_SLOW: Transition = { duration: 0.25, ease: [0.16, 1, 0.3, 1] };

export const fadeIn: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: TRANSITION_BASE },
  exit: { opacity: 0, transition: TRANSITION_FAST },
};

export const fadeInUp: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: { opacity: 1, y: 0, transition: TRANSITION_BASE },
  exit: { opacity: 0, y: 4, transition: TRANSITION_FAST },
};

export const scaleIn: Variants = {
  hidden: { opacity: 0, scale: 0.97 },
  visible: { opacity: 1, scale: 1, transition: TRANSITION_BASE },
  exit: { opacity: 0, scale: 0.98, transition: TRANSITION_FAST },
};

export const staggerContainer: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.04 } },
};

export const slideInFromRight: Variants = {
  hidden: { x: '100%' },
  visible: { x: 0, transition: TRANSITION_SLOW },
  exit: { x: '100%', transition: TRANSITION_BASE },
};

export const slideInFromLeft: Variants = {
  hidden: { x: '-100%' },
  visible: { x: 0, transition: TRANSITION_SLOW },
  exit: { x: '-100%', transition: TRANSITION_BASE },
};

export const slideInFromBottom: Variants = {
  hidden: { y: '100%' },
  visible: { y: 0, transition: TRANSITION_SLOW },
  exit: { y: '100%', transition: TRANSITION_BASE },
};
