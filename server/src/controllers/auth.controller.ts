import type { Request, Response } from 'express';
import * as authService from '../services/auth.service';
import { getUserById } from '../services/user.service';
import type { RequestContext } from '../types/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { AuthenticationError } from '../utils/errors';
import { clearRefreshCookie, REFRESH_COOKIE_NAME, setRefreshCookie } from '../utils/refreshCookie';

function getContext(req: Request): RequestContext {
  return {
    ipAddress: req.ip ?? 'unknown',
    userAgent: req.headers['user-agent'] ?? null,
  };
}

function readRefreshCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[REFRESH_COOKIE_NAME];
  return typeof value === 'string' ? value : undefined;
}

export const register = asyncHandler(async (req: Request, res: Response) => {
  const { user } = await authService.register(req.body, getContext(req));
  res.status(201).json({ success: true, data: { user } });
});

export const login = asyncHandler(async (req: Request, res: Response) => {
  const result = await authService.login(req.body, getContext(req));
  setRefreshCookie(res, result.refreshToken, result.refreshTokenExpiresAt);
  res.status(200).json({
    success: true,
    data: { accessToken: result.accessToken, user: result.user },
  });
});

export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const result = await authService.refresh(readRefreshCookie(req), getContext(req));
  setRefreshCookie(res, result.refreshToken, result.refreshTokenExpiresAt);
  res.status(200).json({ success: true, data: { accessToken: result.accessToken } });
});

export const logout = asyncHandler(async (req: Request, res: Response) => {
  await authService.logout(readRefreshCookie(req), getContext(req));
  clearRefreshCookie(res);
  res.status(200).json({ success: true, data: null });
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AuthenticationError('Authentication required');
  const user = await getUserById(req.user.id);
  res.status(200).json({ success: true, data: { user } });
});
