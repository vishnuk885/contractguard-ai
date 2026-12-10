import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  Download,
  FileSearch,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { AuditLogRecord } from '../../../shared/types.ts';
import {
  EmptyState,
  PageHeader,
  SlideOverDrawer,
  TableSkeleton,
} from '../components/UIPrimitives.tsx';
import {
  formatDateTime,
  formatNumber,
  translateRole,
  translateStatus,
} from '../i18n/formatters.ts';
import { apiRequest } from '../services/api.ts';

function AuditStatusLabel({ status }: { status: AuditLogRecord['status'] }) {
  const { t } = useTranslation();
  if (status === 'SUCCESS') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[var(--cg-lo)]">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>{t('statuses.SUCCESS')}</span>
      </span>
    );
  }
  if (status === 'DENIED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[var(--cg-md)]">
        <ShieldAlert className="w-3.5 h-3.5" />
        <span>{t('statuses.DENIED')}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[var(--cg-hi)]">
      <XCircle className="w-3.5 h-3.5" />
      <span>{translateStatus(status, t)}</span>
    </span>
  );
}

export function AuditLogsPage() {
  const { t, i18n } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'SUCCESS' | 'DENIED' | 'FAILED'>('ALL');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [selectedLog, setSelectedLog] = useState<AuditLogRecord | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['audit-logs-full'],
    queryFn: () => apiRequest<{ logs: AuditLogRecord[] }>('/audit'),
  });

  const logs = data?.logs || [];

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((l) => {
      if (statusFilter !== 'ALL' && l.status !== statusFilter) return false;
      if (roleFilter !== 'ALL' && l.actorRole !== roleFilter) return false;
      if (!q) return true;
      return (
        l.action.toLowerCase().includes(q) ||
        (l.actorEmail || 'system').toLowerCase().includes(q) ||
        l.resourceType.toLowerCase().includes(q) ||
        (l.resourceId || '').toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q)
      );
    });
  }, [logs, searchQuery, statusFilter, roleFilter]);

  const exportCsv = () => {
    const headers = ['Timestamp', 'Action', 'Actor Email', 'Actor Role', 'Resource Type', 'Resource ID', 'Status', 'Details', 'IP'];
    const escapeCell = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const rows = filteredLogs.map((l) => [
      l.createdAt,
      l.action,
      l.actorEmail || 'SYSTEM',
      l.actorRole,
      l.resourceType,
      l.resourceId || '',
      l.status,
      l.details,
      l.ipAddress || '',
    ]);
    const csv = [headers, ...rows].map((row) => row.map((c) => escapeCell(String(c))).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `contractguard-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (isLoading) return <TableSkeleton rows={6} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('audit.title')}
        actions={
          <button
            type="button"
            onClick={exportCsv}
            disabled={filteredLogs.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
            <span>
              {t('audit.exportAuditCsv', { count: formatNumber(filteredLogs.length, i18n.language) })}
            </span>
          </button>
        }
      />

      {/* Filters & Table */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[var(--cg-bd)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileSearch className="w-4 h-4 text-[var(--cg-ac)]" />
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('audit.eventsTitle', { count: formatNumber(filteredLogs.length, i18n.language) })}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('audit.searchPlaceholder')}
                className="ps-8 pe-3 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] w-60 focus:outline-none focus:border-[var(--cg-ac)]"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              aria-label={t('audit.filterStatusAria')}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
            >
              <option value="ALL">{t('audit.allStatuses')}</option>
              <option value="SUCCESS">{t('statuses.SUCCESS')}</option>
              <option value="DENIED">{t('statuses.DENIED')}</option>
              <option value="FAILED">{t('statuses.FAILED')}</option>
            </select>

            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as any)}
              aria-label={t('audit.filterRoleAria')}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
            >
              <option value="ALL">{t('audit.allRoles')}</option>
              <option value="SUPER_ADMIN">{translateRole('SUPER_ADMIN', t)}</option>
              <option value="ORG_ADMIN">{translateRole('ORG_ADMIN', t)}</option>
              <option value="MANAGER_REVIEWER">{translateRole('MANAGER_REVIEWER', t)}</option>
              <option value="ANALYST">{translateRole('ANALYST', t)}</option>
              <option value="STANDARD_USER">{translateRole('STANDARD_USER', t)}</option>
              <option value="READ_ONLY_REVIEWER">{translateRole('READ_ONLY_REVIEWER', t)}</option>
              <option value="LEGAL_REVIEWER">{translateRole('LEGAL_REVIEWER', t)}</option>
              <option value="USER">{translateRole('USER', t)}</option>
              <option value="SYSTEM">{translateRole('SYSTEM', t)}</option>
            </select>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={FileSearch}
              title={t('audit.noLogsYet')}
              description={t('audit.emptyDesc')}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)]">
                <tr>
                  <th className="px-5 py-3 font-medium">{t('audit.timestampCol')}</th>
                  <th className="px-4 py-3 font-medium">{t('audit.actionCol')}</th>
                  <th className="px-4 py-3 font-medium">{t('audit.actorCol')}</th>
                  <th className="px-4 py-3 font-medium">{t('audit.resourceCol')}</th>
                  <th className="px-4 py-3 font-medium">{t('audit.statusCol')}</th>
                  <th className="px-5 py-3 font-medium">{t('audit.detailsCol')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cg-bd)]">
                {filteredLogs.map((log) => (
                  <tr
                    key={log.id}
                    onClick={() => setSelectedLog(log)}
                    className="hover:bg-[var(--cg-bg)] cursor-pointer transition-colors"
                  >
                    <td className="px-5 py-3 tabular-nums whitespace-nowrap text-[var(--cg-mu)]">
                      {formatDateTime(log.createdAt, i18n.language)}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-[var(--cg-ac)]">
                      {log.action}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-[var(--cg-fg)]">
                        {log.actorEmail || t('roles.SYSTEM')}
                      </div>
                      <div className="text-[11px] font-mono text-[var(--cg-mu)]">
                        {translateRole(log.actorRole, t)}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[var(--cg-mu)]">
                      {log.resourceType}
                      {log.resourceId ? ` · ${log.resourceId.slice(0, 8)}` : ''}
                    </td>
                    <td className="px-4 py-3">
                      <AuditStatusLabel status={log.status} />
                    </td>
                    <td className="px-5 py-3 text-[var(--cg-mu)] max-w-xs truncate">
                      {log.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Event Detail Drawer */}
      <SlideOverDrawer
        open={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        title={selectedLog?.action || t('audit.detailTitleFallback')}
        subtitle={selectedLog ? formatDateTime(selectedLog.createdAt, i18n.language) : undefined}
      >
        {selectedLog && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                <div className="text-[var(--cg-mu)]">{t('common.status')}</div>
                <div className="mt-1">
                  <AuditStatusLabel status={selectedLog.status} />
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                <div className="text-[var(--cg-mu)]">{t('audit.eventId')}</div>
                <div className="mt-1 font-mono text-[var(--cg-fg)] break-all">
                  {selectedLog.id}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                <div className="text-[var(--cg-mu)]">{t('audit.actorCol')}</div>
                <div className="mt-1 font-semibold text-[var(--cg-fg)]">
                  {selectedLog.actorEmail || t('roles.SYSTEM')}
                </div>
                <div className="font-mono text-[11px] text-[var(--cg-mu)]">
                  {t('audit.rolePrefix', { role: translateRole(selectedLog.actorRole, t) })}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                <div className="text-[var(--cg-mu)]">{t('audit.resourceCol')}</div>
                <div className="mt-1 font-mono text-[var(--cg-fg)] break-all">
                  {selectedLog.resourceType}
                  {selectedLog.resourceId ? ` (${selectedLog.resourceId})` : ''}
                </div>
              </div>
            </div>

            {selectedLog.ipAddress && (
              <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                <div className="text-[var(--cg-mu)]">{t('audit.ipCol')}</div>
                <div className="mt-1 font-mono text-[var(--cg-fg)]">
                  {selectedLog.ipAddress}
                </div>
              </div>
            )}

            <div className="p-3.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
              <div className="text-[var(--cg-mu)] mb-1">{t('audit.detailsHeading')}</div>
              <p className="text-[var(--cg-fg)] leading-relaxed">
                {selectedLog.details}
              </p>
            </div>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}
