import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});

// jsdom doesn't implement matchMedia — needed by the theme system's
// prefers-color-scheme check and framer-motion's useReducedMotion, both of
// which run during ordinary component renders in tests, not just in
// dedicated theme/motion tests.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

// jsdom also doesn't implement ResizeObserver — cmdk (the command palette)
// uses it to measure its list for a smooth expand animation.
if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// ...nor Element.scrollIntoView — cmdk calls it to keep the
// keyboard-highlighted item visible.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

