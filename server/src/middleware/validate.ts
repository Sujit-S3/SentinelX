import type { NextFunction, Request, Response } from 'express';
import type { ZodSchema } from 'zod';

/**
 * Validates { body, query, params } together against one schema and
 * replaces req.body with the parsed (normalized/coerced) result — e.g. so
 * a lowercased/trimmed email from a Zod .transform() is what controllers
 * actually see. Zod errors flow to the existing errorHandler (Phase 2),
 * which already renders them as 400 VALIDATION_ERROR.
 */
export function validate(schema: ZodSchema) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const parsed = schema.parse({ body: req.body, query: req.query, params: req.params }) as {
        body?: unknown;
        query?: unknown;
        params?: unknown;
      };
      if (parsed.body !== undefined) req.body = parsed.body;
      if (parsed.query !== undefined) req.query = parsed.query as typeof req.query;
      if (parsed.params !== undefined) req.params = parsed.params as typeof req.params;
      next();
    } catch (err) {
      next(err);
    }
  };
}
