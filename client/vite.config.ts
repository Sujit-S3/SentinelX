import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// https://vite.dev/config/
export default defineConfig({
  // Single .env(.example) lives at the repo root; only VITE_-prefixed keys
  // are ever exposed to client code (Vite's own safety rule).
  envDir: '..',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
  },
  build: {
    rollupOptions: {
      output: {
        // Without this, Rollup's automatic chunking decides on its own
        // which shared dependencies land in the main entry chunk vs a
        // separate chunk — a decision that can shift between builds with
        // no source change (observed in Phase 11/12: the main chunk and
        // the icon-set chunk changed size across builds with byte-identical
        // source). Pinning the heaviest, rarely-changing vendor libraries
        // to their own named chunks makes the split deterministic and lets
        // browsers cache them independently of app-code changes.
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/](react|react-dom|react-router-dom|scheduler)[\\/]/.test(id))
            return 'vendor-react';
          if (id.includes('framer-motion')) return 'vendor-motion';
          if (id.includes('recharts') || id.includes('d3-')) return 'vendor-charts';
          if (id.includes('cmdk')) return 'vendor-cmdk';
          return undefined;
        },
      },
    },
  },
});
