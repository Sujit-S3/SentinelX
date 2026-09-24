import { randomUUID } from 'node:crypto';
import pinoHttp from 'pino-http';
import { logger } from '../utils/logger';

/**
 * Deliberately minimal serializers: only method/url/status/requestId ever
 * reach the logs. Headers (including Authorization/Cookie) are never
 * serialized at all, rather than relying solely on redact-path matching.
 */
export function reqSerializer(req: { id?: string | number; method: string; url: string }): {
  id?: string | number;
  method: string;
  url: string;
} {
  return { id: req.id, method: req.method, url: req.url };
}

export function resSerializer(res: { statusCode: number }): { statusCode: number } {
  return { statusCode: res.statusCode };
}

export const requestLogger = pinoHttp({
  logger,
  genReqId(req, res) {
    const existing = req.headers['x-request-id'];
    const id = typeof existing === 'string' && existing.length > 0 ? existing : randomUUID();
    res.setHeader('X-Request-Id', id);
    return id;
  },
  customLogLevel(_req, res, err) {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  serializers: {
    req: reqSerializer,
    res: resSerializer,
  },
});
