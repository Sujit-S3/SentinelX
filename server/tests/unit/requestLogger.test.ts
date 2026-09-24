import { describe, expect, it } from 'vitest';
import { reqSerializer, resSerializer } from '../../src/middleware/requestLogger';

describe('request logger serializers', () => {
  it('never includes headers (authorization, cookie, or otherwise) in the logged request', () => {
    const fakeReq = {
      id: 'req-1',
      method: 'POST',
      url: '/health',
      headers: {
        authorization: 'Bearer super-secret-token',
        cookie: 'refreshToken=super-secret-cookie',
        'user-agent': 'vitest',
      },
    };

    const serialized = reqSerializer(fakeReq);

    expect(serialized).toEqual({ id: 'req-1', method: 'POST', url: '/health' });
    expect(serialized).not.toHaveProperty('headers');
    expect(JSON.stringify(serialized)).not.toContain('super-secret');
  });

  it('only logs the status code for responses', () => {
    const serialized = resSerializer({ statusCode: 503 });
    expect(serialized).toEqual({ statusCode: 503 });
  });
});
