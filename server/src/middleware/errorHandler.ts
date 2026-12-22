import { Prisma } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { z, ZodError } from 'zod';
import { logger } from '../utils/logger';
import { AppError } from '../utils/errors';

interface ErrorResponseBody {
  success: false;
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: unknown;
  };
}

function respond(res: Response, status: number, body: ErrorResponseBody): void {
  res.status(status).json(body);
}

/**
 * Central error handler. Every response body follows the same
 * { success: false, error: { code, message, requestId } } shape and never
 * includes a stack trace, SQL detail, connection string, file path, or env
 * var — those go to the log line (with requestId as the join key) instead.
 *
 * Must keep all four parameters (including the unused `next`) — Express
 * detects error-handling middleware by function arity.
 */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = typeof req.id === 'string' ? req.id : undefined;

  if (err instanceof ZodError) {
    logger.warn({ err, requestId }, 'Validation error');
    respond(res, 400, {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request',
        requestId,
        details: z.flattenError(err),
      },
    });
    return;
  }

  // body-parser (express.json()) throws a plain SyntaxError with
  // .status/.statusCode/.expose attached (the standard `http-errors`
  // convention) for a malformed body — including, in strict mode, a
  // syntactically-valid-JSON-but-non-object/array body like a bare `null`.
  // Without this check it falls through to the generic 500 below, turning
  // a client mistake into a misleading "server crash". Phase 11
  // live-integration finding: the frontend was sending exactly this
  // (`axios.post(url, null, ...)`, now fixed) and it surfaced as a 500 that
  // silently broke session restoration on every hard page reload.
  if (
    err instanceof SyntaxError &&
    'status' in err &&
    (err as SyntaxError & { status?: unknown }).status === 400
  ) {
    logger.warn({ err, requestId }, 'Malformed request body');
    respond(res, 400, {
      success: false,
      error: {
        code: 'INVALID_REQUEST_BODY',
        message: 'Request body must be valid JSON',
        requestId,
      },
    });
    return;
  }

  if (err instanceof AppError) {
    const level = err.statusCode >= 500 ? 'error' : 'warn';
    logger[level]({ err, requestId, context: err.context }, err.message);
    respond(res, err.statusCode, {
      success: false,
      error: { code: err.code, message: err.message, requestId },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    logger.error({ err, requestId, prismaCode: err.code }, 'Prisma known request error');

    if (err.code === 'P2002') {
      respond(res, 409, {
        success: false,
        error: { code: 'CONFLICT', message: 'A record with this value already exists', requestId },
      });
      return;
    }

    if (err.code === 'P2025') {
      respond(res, 404, {
        success: false,
        error: { code: 'NOT_FOUND', message: 'Record not found', requestId },
      });
      return;
    }

    respond(res, 500, {
      success: false,
      error: { code: 'DATABASE_ERROR', message: 'A database error occurred', requestId },
    });
    return;
  }

  logger.error({ err, requestId }, 'Unhandled error');
  respond(res, 500, {
    success: false,
    error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred', requestId },
  });
}
