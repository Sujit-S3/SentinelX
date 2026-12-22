import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import {
  ACCESS_TOKEN_AUDIENCE,
  hashRefreshToken,
  JWT_ISSUER,
  REFRESH_TOKEN_AUDIENCE,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '../../src/services/token.service';
import { AuthenticationError } from '../../src/utils/errors';

describe('access tokens', () => {
  it('accepts a validly signed token and returns its claims', () => {
    const { token } = signAccessToken('user-1', 'ANALYST');
    const payload = verifyAccessToken(token);
    expect(payload.sub).toBe('user-1');
    expect(payload.role).toBe('ANALYST');
    expect(payload.iss).toBe(JWT_ISSUER);
    expect(payload.aud).toBe(ACCESS_TOKEN_AUDIENCE);
    expect(payload.jti).toEqual(expect.any(String));
  });

  it('rejects an expired token', () => {
    const token = jwt.sign({ sub: 'user-1', role: 'VIEWER' }, config.jwt.accessSecret, {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: ACCESS_TOKEN_AUDIENCE,
      expiresIn: -10, // already expired
      jwtid: 'test-jti',
    });
    expect(() => verifyAccessToken(token)).toThrow(AuthenticationError);
  });

  it('rejects a malformed token', () => {
    expect(() => verifyAccessToken('not.a.jwt')).toThrow(AuthenticationError);
    expect(() => verifyAccessToken('')).toThrow(AuthenticationError);
    expect(() => verifyAccessToken('garbage')).toThrow(AuthenticationError);
  });

  it('rejects a token signed with the wrong secret (invalid signature)', () => {
    const token = jwt.sign(
      { sub: 'user-1', role: 'VIEWER' },
      'a-completely-different-secret-value',
      {
        algorithm: 'HS256',
        issuer: JWT_ISSUER,
        audience: ACCESS_TOKEN_AUDIENCE,
        expiresIn: 900,
        jwtid: 'test-jti',
      },
    );
    expect(() => verifyAccessToken(token)).toThrow(AuthenticationError);
  });

  it('rejects a token with the wrong issuer', () => {
    const token = jwt.sign({ sub: 'user-1', role: 'VIEWER' }, config.jwt.accessSecret, {
      algorithm: 'HS256',
      issuer: 'some-other-issuer',
      audience: ACCESS_TOKEN_AUDIENCE,
      expiresIn: 900,
      jwtid: 'test-jti',
    });
    expect(() => verifyAccessToken(token)).toThrow(AuthenticationError);
  });

  it('rejects a token with the wrong audience', () => {
    const token = jwt.sign({ sub: 'user-1', role: 'VIEWER' }, config.jwt.accessSecret, {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: 'some-other-audience',
      expiresIn: 900,
      jwtid: 'test-jti',
    });
    expect(() => verifyAccessToken(token)).toThrow(AuthenticationError);
  });

  it('rejects a refresh token presented as an access token (audience separation)', () => {
    const { token } = signRefreshToken('user-1', 'some-refresh-jti');
    expect(() => verifyAccessToken(token)).toThrow(AuthenticationError);
  });

  it('rejects alg:none (unsigned) tokens', () => {
    const noneToken = jwt.sign({ sub: 'user-1', role: 'ADMIN' }, '', {
      algorithm: 'none',
      issuer: JWT_ISSUER,
      audience: ACCESS_TOKEN_AUDIENCE,
      expiresIn: 900,
      jwtid: 'test-jti',
    });
    expect(() => verifyAccessToken(noneToken)).toThrow(AuthenticationError);
  });

  it('rejects a token missing required claims (role, jti)', () => {
    const tokenMissingRole = jwt.sign({ sub: 'user-1' }, config.jwt.accessSecret, {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: ACCESS_TOKEN_AUDIENCE,
      expiresIn: 900,
      jwtid: 'test-jti',
    });
    expect(() => verifyAccessToken(tokenMissingRole)).toThrow(AuthenticationError);

    const tokenMissingJti = jwt.sign({ sub: 'user-1', role: 'VIEWER' }, config.jwt.accessSecret, {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: ACCESS_TOKEN_AUDIENCE,
      expiresIn: 900,
    });
    expect(() => verifyAccessToken(tokenMissingJti)).toThrow(AuthenticationError);
  });

  it('never reveals which specific check failed in the error message', () => {
    const expired = jwt.sign({ sub: 'x', role: 'VIEWER' }, config.jwt.accessSecret, {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: ACCESS_TOKEN_AUDIENCE,
      expiresIn: -1,
      jwtid: 'j',
    });
    const badSig = jwt.sign({ sub: 'x', role: 'VIEWER' }, 'wrong', {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: ACCESS_TOKEN_AUDIENCE,
      expiresIn: 900,
      jwtid: 'j',
    });

    let msg1 = '';
    let msg2 = '';
    try {
      verifyAccessToken(expired);
    } catch (e) {
      msg1 = (e as Error).message;
    }
    try {
      verifyAccessToken(badSig);
    } catch (e) {
      msg2 = (e as Error).message;
    }
    expect(msg1).toBe(msg2);
  });
});

describe('refresh tokens', () => {
  it('accepts a validly signed token', () => {
    const { token, jti } = signRefreshToken('user-1', 'rt-abc');
    const payload = verifyRefreshToken(token);
    expect(payload.sub).toBe('user-1');
    expect(payload.jti).toBe('rt-abc');
    expect(jti).toBe('rt-abc');
    expect(payload.aud).toBe(REFRESH_TOKEN_AUDIENCE);
  });

  it('rejects an access token presented as a refresh token (audience separation, different secret)', () => {
    const { token } = signAccessToken('user-1', 'VIEWER');
    expect(() => verifyRefreshToken(token)).toThrow(AuthenticationError);
  });

  it('rejects a refresh token signed with the access-token secret', () => {
    const token = jwt.sign({ sub: 'user-1' }, config.jwt.accessSecret, {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: REFRESH_TOKEN_AUDIENCE,
      expiresIn: 900,
      jwtid: 'rt-x',
    });
    expect(() => verifyRefreshToken(token)).toThrow(AuthenticationError);
  });
});

describe('hashRefreshToken', () => {
  it('is deterministic and produces a 64-char hex sha256 digest', () => {
    const h1 = hashRefreshToken('some-token-value');
    const h2 = hashRefreshToken('some-token-value');
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
  });

  it('produces different hashes for different tokens', () => {
    expect(hashRefreshToken('token-a')).not.toBe(hashRefreshToken('token-b'));
  });
});
