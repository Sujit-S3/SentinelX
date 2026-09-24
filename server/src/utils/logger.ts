import pino from 'pino';
import { config } from '../config';

/**
 * Base application logger. Request/response logging (with its own minimal
 * field set) lives in middleware/requestLogger.ts; this instance is for
 * everything else (startup, shutdown, background work, error context).
 *
 * The redact list is defense-in-depth: nothing in this codebase currently
 * logs a raw body or header object, but if future code ever does, these
 * paths are scrubbed rather than trusting every call site to remember.
 */
export const logger = pino({
  level: config.logging.level,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.passwordHash',
      '*.token',
      '*.accessToken',
      '*.refreshToken',
      '*.tokenHash',
      '*.jwt',
      '*.secret',
    ],
    censor: '[REDACTED]',
  },
  transport: config.env.isDevelopment
    ? {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
      }
    : undefined,
});
