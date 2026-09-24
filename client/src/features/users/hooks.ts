import { useQuery } from '@tanstack/react-query';
import * as usersApi from '../../lib/api/endpoints/users';
import { queryKeys } from '../../lib/query/queryKeys';
import type { ListUsersParams } from '../../lib/api/endpoints/users';

/** No mutation hooks: the backend exposes only GET /api/users and
 *  GET /api/users/:id (see docs/api.md) — there is no user-mutation
 *  endpoint to wire up, and the brief is explicit that none should be
 *  invented. */
export function useUsers(params: ListUsersParams) {
  return useQuery({
    queryKey: queryKeys.users.list(params),
    queryFn: () => usersApi.listUsers(params),
  });
}

export function useUser(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.users.detail(id ?? ''),
    queryFn: () => usersApi.getUserById(id!),
    enabled: !!id,
  });
}
