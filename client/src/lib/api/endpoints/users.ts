import { apiClient } from '../client';
import type { ApiSuccess, Pagination, User } from '../../../types/api';

export interface ListUsersParams {
  page?: number;
  limit?: number;
}

export interface ListUsersResult {
  users: User[];
  pagination: Pagination;
}

/** ADMIN only — the backend rejects any other role with 403. */
export async function listUsers(params: ListUsersParams = {}): Promise<ListUsersResult> {
  const { data } = await apiClient.get<ApiSuccess<User[]>>('/api/users', { params });
  return { users: data.data, pagination: data.pagination! };
}

export async function getUserById(id: string): Promise<User> {
  const { data } = await apiClient.get<ApiSuccess<{ user: User }>>(`/api/users/${id}`);
  return data.data.user;
}
