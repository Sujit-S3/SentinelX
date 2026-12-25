import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import hpp from 'hpp';
import { config } from './config';
import { errorHandler } from './middleware/errorHandler';
import { notFoundHandler } from './middleware/notFoundHandler';
import { requestLogger } from './middleware/requestLogger';
import { mountClient } from './routes/client.routes';
import { alertRouter } from './routes/alert.routes';
import { auditLogRouter } from './routes/auditLog.routes';
import { authRouter } from './routes/auth.routes';
import { dashboardRouter } from './routes/dashboard.routes';
import { docsRouter } from './routes/docs.routes';
import { healthRouter } from './routes/health.routes';
import { incidentRouter } from './routes/incident.routes';
import { securityEventRouter } from './routes/securityEvent.routes';
import { userRouter } from './routes/user.routes';

/**
 * Express application wiring only: middleware, routes, error handling.
 * No business logic, no config parsing, no process lifecycle — that's
 * server.ts's job.
 */
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    cors({
      origin: config.cors.origin,
      credentials: true,
    }),
  );
  app.use(compression());
  app.use(hpp());
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(requestLogger);

  app.use('/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/users', userRouter);
  app.use('/api/events', securityEventRouter);
  app.use('/api/alerts', alertRouter);
  app.use('/api/incidents', incidentRouter);
  app.use('/api/audit-logs', auditLogRouter);
  app.use('/api/dashboard', dashboardRouter);
  // Swagger UI's bundled page needs inline script/style, which the global
  // strict CSP above would otherwise block — override CSP for this one
  // route rather than relaxing it everywhere.
  app.use(
    '/api/docs',
    helmet({
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          'script-src': ["'self'", "'unsafe-inline'"],
          'style-src': ["'self'", "'unsafe-inline'"],
        },
      },
    }),
    docsRouter,
  );

  // This opt-in hosts the built SPA on the API origin, without shadowing unknown API routes.
  if (config.server.serveClient) mountClient(app);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
