import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type Express } from 'express';
import helmet from 'helmet';

const dist = resolve(__dirname, '../../../client/dist');
const shell = resolve(dist, 'index.html');
const clientPages = [
  '/',
  '/login',
  '/register',
  '/dashboard',
  '/events',
  '/events/:id',
  '/alerts',
  '/alerts/:id',
  '/incidents',
  '/incidents/:id',
  '/settings',
  '/support',
  '/audit-logs',
  '/users',
  '/users/:id',
  '/unauthorized',
];

/** Optional single-origin deployment. Only known client routes can receive
 * index.html. API requests, health routes, and missing static assets retain
 * the existing JSON 404/error behavior rather than a misleading HTML 200.
 */
export function mountClient(app: Express): void {
  if (!existsSync(shell)) throw new Error('SERVE_CLIENT=true requires a built client/dist');
  const headers = helmet({
    frameguard: { action: 'deny' },
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        'script-src': ["'self'"],
        // Recharts/Framer Motion use inline styles; Google Fonts are existing
        // SPA dependencies. Keep this policy scoped to static client routes.
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
        'connect-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': null,
      },
    },
  });
  app.use(
    '/assets',
    headers,
    (_req, res, next) => {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      next();
    },
    express.static(resolve(dist, 'assets'), {
      maxAge: '1y',
      immutable: true,
      index: false,
      redirect: false,
    }),
  );
  app.get('/favicon.svg', headers, (_req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.sendFile(resolve(dist, 'favicon.svg'));
  });
  app.get(clientPages, headers, (_req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(shell);
  });
}
