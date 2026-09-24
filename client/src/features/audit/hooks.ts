import { useQuery } from '@tanstack/react-query';
import * as auditLogsApi from '../../lib/api/endpoints/auditLogs';
import { queryKeys } from '../../lib/query/queryKeys';
import type { ListAuditLogsParams } from '../../lib/api/endpoints/auditLogs';

/** `enabled` lets callers (e.g. an alert/incident detail page's ADMIN-only
 *  audit trail panel) avoid firing this ADMIN-only request at all for a
 *  non-ADMIN viewer, rather than firing it and discarding a 403. */
export function useAuditLogs(params: ListAuditLogsParams, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.auditLogs.list(params),
    queryFn: () => auditLogsApi.listAuditLogs(params),
    enabled: options?.enabled,
  });
}
