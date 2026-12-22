import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

/**
 * Kept separate from vite.config.ts rather than merging a `test` block
 * into it: `vitest` (pinned to match the server workspace's version)
 * bundles its own internal vite copy one major behind this project's
 * top-level `vite`, so `vitest/config`'s `defineConfig` and plain
 * `vite`'s `defineConfig` structurally disagree on the `Plugin` type —
 * mixing them in one file makes `tsc` reject the `plugins` array. Vitest
 * resolves this file in preference to vite.config.ts automatically, so
 * `vite dev`/`vite build` (which never read this file) are unaffected.
 */
export default defineConfig({
  envDir: '..',
  plugins: [react(), tailwindcss()],
  test: {
    // No `globals: true` — matches the server workspace's own convention
    // of importing describe/it/expect/vi explicitly from 'vitest' rather
    // than relying on injected globals.
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: true,
  },
});
