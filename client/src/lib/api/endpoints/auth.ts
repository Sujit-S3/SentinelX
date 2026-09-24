import { apiClient, refreshAccessToken } from '../client';
import type { ApiSuccess, LoginResponse, RefreshResponse, User } from '../../../types/api';

export interface RegisterInput {
  email: string;
  password: string;
  name: string;
}

export async function register(input: RegisterInput): Promise<User> {
  const { data } = await apiClient.post<ApiSuccess<{ user: User }>>('/api/auth/register', input);
  return data.data.user;
}

export interface LoginInput {
  email: string;
  password: string;
}

export async function login(input: LoginInput): Promise<LoginResponse> {
  const { data } = await apiClient.post<ApiSuccess<LoginResponse>>('/api/auth/login', input);
  return data.data;
}

/** Delegates to client.ts's single-flight `refreshAccessToken` rather than
 *  posting directly, so every caller of this function — including
 *  AuthContext's mount-time session-restoration effect, which React
 *  StrictMode invokes twice in development — shares one in-flight refresh
 *  instead of firing a duplicate, un-deduped request. See the regression
 *  test in lib/api/client.test.ts. */
export async function refresh(): Promise<RefreshResponse> {
  const accessToken = await refreshAccessToken();
  return { accessToken };
}

/** Always resolves, even with no session — logout is idempotent. */
export async function logout(): Promise<void> {
  await apiClient.post<ApiSuccess<null>>('/api/auth/logout', undefined);
}

export async function getCurrentUser(): Promise<User> {
  const { data } = await apiClient.get<ApiSuccess<{ user: User }>>('/api/auth/me');
  return data.data.user;
}
