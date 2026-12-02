import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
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
import { apiRequest } from '../services/api.ts';

function AuditStatusLabel({ status }: { status: AuditLogRecord['status'] }) {
  if (status === 'SUCCESS') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[#13A878] dark:text-[#34D399]">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>SUCCESS</span>
      </span>
    );
  }
  if (status === 'DENIED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[#C4820A] dark:text-[#FBBF24]">
        <ShieldAlert className="w-3.5 h-3.5" />
        <span>DENIED</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[#E5484D] dark:text-[#F87171]">
      <XCircle className="w-3.5 h-3.5" />
      <span>FAILED</span>
    </span>
  );
}

export function AuditLogsPage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'SUCCESS' | 'DENIED' | 'FAILED'>('ALL');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'LEGAL_REVIEWER' | 'USER' | 'SYSTEM'>('ALL');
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
        title="Audit Logs"
        actions={
          <button
            type="button"
            onClick={exportCsv}
            disabled={filteredLogs.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#EDF1FA] dark:hover:bg-[#15204B] disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-[#246BFD] dark:text-[#19D5E8]" />
            <span>Export CSV ({filteredLogs.length})</span>
          </button>
        }
      />

      {/* Filters & Table */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileSearch className="w-4 h-4 text-[#246BFD] dark:text-[#19D5E8]" />
            <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Audit Events ({filteredLogs.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#5A6786] dark:text-[#96A7CC] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search action, actor, resource..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] w-60 focus:outline-none focus:border-[#246BFD]"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              aria-label="Filter by audit status"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
            >
              <option value="ALL">All Statuses</option>
              <option value="SUCCESS">Success</option>
              <option value="DENIED">Denied</option>
              <option value="FAILED">Failed</option>
            </select>

            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as any)}
              aria-label="Filter by actor role"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
            >
              <option value="ALL">All Roles</option>
              <option value="LEGAL_REVIEWER">Legal Reviewer</option>
              <option value="USER">User</option>
              <option value="SYSTEM">System</option>
            </select>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={FileSearch}
              title="No audit log entries found"
              description="Adjust your search query or status filters to inspect governance events."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#5A6786] dark:text-[#96A7CC]">
                <tr>
                  <th className="px-5 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">Actor</th>
                  <th className="px-4 py-3 font-medium">Resource</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                {filteredLogs.map((log) => (
                  <tr
                    key={log.id}
                    onClick={() => setSelectedLog(log)}
                    className="hover:bg-[#F5F7FC]/80 dark:hover:bg-[#15204B]/60 cursor-pointer transition-colors"
                  >
                    <td className="px-5 py-3 tabular-nums whitespace-nowrap text-[#5A6786] dark:text-[#96A7CC]">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-[#246BFD] dark:text-[#19D5E8]">
                      {log.action}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-[#0B1230] dark:text-[#F1F5FD]">
                        {log.actorEmail || 'SYSTEM'}
                      </div>
                      <div className="text-[11px] font-mono text-[#5A6786] dark:text-[#96A7CC]">
                        {log.actorRole}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[#5A6786] dark:text-[#96A7CC]">
                      {log.resourceType}
                      {log.resourceId ? ` · ${log.resourceId.slice(0, 8)}` : ''}
                    </td>
                    <td className="px-4 py-3">
                      <AuditStatusLabel status={log.status} />
                    </td>
                    <td className="px-5 py-3 text-[#5A6786] dark:text-[#96A7CC] max-w-xs truncate">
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
        title={selectedLog?.action || 'Audit Event'}
        subtitle={selectedLog ? new Date(selectedLog.createdAt).toLocaleString() : undefined}
      >
        {selectedLog && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                <div className="text-[#5A6786] dark:text-[#96A7CC]">Status</div>
                <div className="mt-1">
                  <AuditStatusLabel status={selectedLog.status} />
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                <div className="text-[#5A6786] dark:text-[#96A7CC]">Event ID</div>
                <div className="mt-1 font-mono text-[#0B1230] dark:text-[#F1F5FD] break-all">
                  {selectedLog.id}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                <div className="text-[#5A6786] dark:text-[#96A7CC]">Actor</div>
                <div className="mt-1 font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                  {selectedLog.actorEmail || 'SYSTEM'}
                </div>
                <div className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                  Role: {selectedLog.actorRole}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                <div className="text-[#5A6786] dark:text-[#96A7CC]">Resource</div>
                <div className="mt-1 font-mono text-[#0B1230] dark:text-[#F1F5FD] break-all">
                  {selectedLog.resourceType}
                  {selectedLog.resourceId ? ` (${selectedLog.resourceId})` : ''}
                </div>
              </div>
            </div>

            {selectedLog.ipAddress && (
              <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                <div className="text-[#5A6786] dark:text-[#96A7CC]">Source IP</div>
                <div className="mt-1 font-mono text-[#0B1230] dark:text-[#F1F5FD]">
                  {selectedLog.ipAddress}
                </div>
              </div>
            )}

            <div className="p-3.5 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
              <div className="text-[#5A6786] dark:text-[#96A7CC] mb-1">Event Details</div>
              <p className="text-[#0B1230] dark:text-[#F1F5FD] leading-relaxed">
                {selectedLog.details}
              </p>
            </div>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}
