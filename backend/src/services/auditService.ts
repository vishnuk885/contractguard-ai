import { db } from '../db/store.ts';
import { AuditLogRecord, UserDTO, UserRole } from '../../../shared/types.ts';

export async function recordAuditLog(params: {
  actor?: Pick<UserDTO, 'id' | 'email' | 'role'> | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  status: 'SUCCESS' | 'DENIED' | 'FAILED';
  details: string;
  ipAddress?: string;
}): Promise<AuditLogRecord> {
  return db.insert('auditLogs', {
    actorId: params.actor?.id ?? null,
    actorEmail: params.actor?.email ?? null,
    actorRole: (params.actor?.role ?? 'SYSTEM') as UserRole | 'SYSTEM',
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId ?? null,
    status: params.status,
    details: params.details,
    ipAddress: params.ipAddress ?? '',
  });
}
