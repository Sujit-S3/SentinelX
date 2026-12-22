import { Prisma } from '@prisma/client';
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { errorHandler } from '../../src/middleware/errorHandler';
import { notFoundHandler } from '../../src/middleware/notFoundHandler';
import { requestLogger } from '../../src/middleware/requestLogger';
import { AuthenticationError, AuthorizationError, ValidationError } from '../../src/utils/errors';

/**
 * A minimal test-only app exercising the real error-handling middleware
 * through synthetic trigger routes. The routes exist only in this test
 * file; the middleware under test is the same errorHandler/notFoundHandler
 * used by the real app.
 */
function buildTestApp() {
  const app = express();
  app.use(requestLogger);
  app.use(express.json());

  app.post('/boom/echo-body', (req: Request, res: Response) => {
    res.status(200).json({ received: req.body });
  });
  app.get('/boom/validation', () => {
    z.object({ email: z.string().email() }).parse({ email: 'not-an-email' });
  });
  app.get('/boom/app-validation', () => {
    throw new ValidationError('Invalid request body');
  });
  app.get('/boom/auth', () => {
    throw new AuthenticationError('Invalid credentials');
  });
  app.get('/boom/forbidden', () => {
    throw new AuthorizationError('Insufficient role');
  });
  app.get('/boom/unexpected', () => {
    throw new Error('raw internal failure: password=hunter2');
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('errorHandler (HTTP-triggered)', () => {
  const app = buildTestApp();

  it('returns a structured 400 for a Zod validation failure', async () => {
    const res = await request(app).get('/boom/validation');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid request' },
    });
    expect(res.body.error.requestId).toEqual(expect.any(String));
    expect(res.body.error.details).toBeDefined();
  });

  it('returns a structured 400 for an application ValidationError', async () => {
    const res = await request(app).get('/boom/app-validation');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid request body' },
    });
  });

  it('returns a structured 401 for an AuthenticationError', async () => {
    const res = await request(app).get('/boom/auth');
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'AUTHENTICATION_ERROR', message: 'Invalid credentials' },
    });
  });

  it('returns a structured 403 for an AuthorizationError', async () => {
    const res = await request(app).get('/boom/forbidden');
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'AUTHORIZATION_ERROR', message: 'Insufficient role' },
    });
  });

  it(
    'a live-infrastructure regression: a bare JSON `null` body (Content-Type: application/json) ' +
      "returns 400 INVALID_REQUEST_BODY, not 500 — express.json()'s strict mode rejects a top-level " +
      'primitive with a SyntaxError carrying its own .status = 400 (the `http-errors` convention), ' +
      "which this handler previously didn't recognize and fell through to the generic 500 branch. " +
      'A real frontend bug (axios.post(url, null, ...) — see client/src/lib/api/client.ts) sent ' +
      'exactly this and silently broke session restoration on every hard page reload',
    async () => {
      const res = await request(app)
        .post('/boom/echo-body')
        .set('Content-Type', 'application/json')
        .send('null');

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ success: false, error: { code: 'INVALID_REQUEST_BODY' } });
    },
  );

  it('a well-formed JSON object body still passes through normally (the strict-mode check only rejects top-level primitives)', async () => {
    const res = await request(app).post('/boom/echo-body').send({ eventId: 'evt-1' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: { eventId: 'evt-1' } });
  });

  it('returns a safe, generic 404 for an unmatched route', async () => {
    const res = await request(app).get('/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
  });

  it('returns a safe generic 500 for an unexpected error and never leaks its raw message', async () => {
    const res = await request(app).get('/boom/unexpected');
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' },
    });
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
    expect(JSON.stringify(res.body)).not.toContain('raw internal failure');
    expect(res.body.error.requestId).toEqual(expect.any(String));
  });

  it('never includes a stack trace in any error response', async () => {
    const paths = ['/boom/validation', '/boom/auth', '/boom/forbidden', '/boom/unexpected'];
    for (const path of paths) {
      const res = await request(app).get(path);
      expect(JSON.stringify(res.body)).not.toMatch(/at .*\(.*:\d+:\d+\)/);
    }
  });
});

describe('errorHandler (direct unit calls for Prisma error mapping)', () => {
  function mockResponse() {
    const res = {
      statusCode: 0,
      body: undefined as unknown,
      status(code: number) {
        res.statusCode = code;
        return res;
      },
      json(payload: unknown) {
        res.body = payload;
        return res;
      },
    };
    return res;
  }

  const req = { id: 'test-request-id' } as unknown as Request;
  const next = (() => {}) as NextFunction;

  it('maps Prisma P2002 (unique constraint) to 409 Conflict', () => {
    const prismaError = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '6.16.3',
      meta: { target: ['email'] },
    });
    const res = mockResponse();

    errorHandler(prismaError, req, res as unknown as Response, next);

    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ success: false, error: { code: 'CONFLICT' } });
    expect(JSON.stringify(res.body)).not.toContain('email');
  });

  it('maps Prisma P2025 (record not found) to 404 Not Found', () => {
    const prismaError = new Prisma.PrismaClientKnownRequestError('Record not found', {
      code: 'P2025',
      clientVersion: '6.16.3',
    });
    const res = mockResponse();

    errorHandler(prismaError, req, res as unknown as Response, next);

    expect(res.statusCode).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
  });

  it('maps other Prisma known-request errors to a generic 500 Database error', () => {
    const prismaError = new Prisma.PrismaClientKnownRequestError('Some other DB error', {
      code: 'P2003',
      clientVersion: '6.16.3',
    });
    const res = mockResponse();

    errorHandler(prismaError, req, res as unknown as Response, next);

    expect(res.statusCode).toBe(500);
    expect(res.body).toMatchObject({ success: false, error: { code: 'DATABASE_ERROR' } });
    expect(JSON.stringify(res.body)).not.toContain('Some other DB error');
  });

  it('maps a body-parser-style SyntaxError (.status = 400, the http-errors convention) to 400, not 500', () => {
    const parseError = Object.assign(
      new SyntaxError('Unexpected token \'n\', "null" is not valid JSON'),
      {
        status: 400,
        statusCode: 400,
        expose: true,
        body: 'null',
      },
    );
    const res = mockResponse();

    errorHandler(parseError, req, res as unknown as Response, next);

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ success: false, error: { code: 'INVALID_REQUEST_BODY' } });
  });

  it('does not misfire on an unrelated plain SyntaxError with no .status (still falls through to the generic 500)', () => {
    const res = mockResponse();

    errorHandler(
      new SyntaxError('unexpected token in application code'),
      req,
      res as unknown as Response,
      next,
    );

    expect(res.statusCode).toBe(500);
    expect(res.body).toMatchObject({ success: false, error: { code: 'INTERNAL_SERVER_ERROR' } });
  });
});
