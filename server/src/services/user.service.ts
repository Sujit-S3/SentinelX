import type { User } from '@prisma/client';
import { userRepository } from '../repositories/user.repository';
import { NotFoundError } from '../utils/errors';

/** Never includes passwordHash. This is the only shape a User is ever
 *  allowed to leave the process in — no route/serializer bypasses it. */
export interface SafeUser {
  id: string;
  email: string;
  name: string;
  role: User['role'];
  isActive: boolean;
  createdAt: Date;
  lastLoginAt: Date | null;
}

export function toSafeUser(user: User): SafeUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export interface ListUsersResult {
  users: SafeUser[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export async function listUsers(page: number, limit: number): Promise<ListUsersResult> {
  const { users, total } = await userRepository.list({ skip: (page - 1) * limit, take: limit });
  return { users: users.map(toSafeUser), total, page, limit, totalPages: Math.ceil(total / limit) };
}

export async function getUserById(id: string): Promise<SafeUser> {
  const user = await userRepository.findById(id);
  if (!user) {
    throw new NotFoundError('User not found');
  }
  return toSafeUser(user);
}
