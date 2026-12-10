import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Building2, FileSearch, KeyRound, Shield, UserPlus, Users } from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '../../../shared/languages.ts';
import { CanonicalUserRole, hasPermission } from '../../../shared/rbac.ts';
import { AuditLogRecord, OrganizationRecord, UserDTO } from '../../../shared/types.ts';
import { PageHeader, TableSkeleton, useToast } from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  formatDateTime,
  formatNumber,
  translateApiError,
  translateRole,
  translateStatus,
} from '../i18n/formatters.ts';
import { apiRequest } from '../services/api.ts';

type AdminTab = 'users' | 'matrix' | 'orgs' | 'audit';

export function AdminPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<AdminTab>('users');
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<CanonicalUserRole>('ANALYST');
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgLang, setNewOrgLang] = useState('en');

  const canManageOrgs = hasPermission(user?.role, 'admin:orgs');
  const canManageRoles = hasPermission(user?.role, 'admin:roles');
  const isSuper = user?.canonicalRole === 'SUPER_ADMIN' || user?.role === 'SUPER_ADMIN';

  const { data: usersData, isLoading: usersLoading } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiRequest<{ users: UserDTO[] }>('/admin/users'),
  });

  const { data: rolesData } = useQuery({
    queryKey: ['admin-roles'],
    queryFn: () =>
      apiRequest<{
        roles: Array<{ role: CanonicalUserRole; displayName: string; permissions: string[] }>;
      }>('/admin/roles'),
  });

  const { data: orgsData } = useQuery({
    queryKey: ['admin-orgs'],
    queryFn: () => apiRequest<{ organizations: OrganizationRecord[] }>('/admin/organizations'),
  });

  const { data: auditData } = useQuery({
    queryKey: ['admin-audit-logs'],
    enabled: tab === 'audit',
    queryFn: () => apiRequest<{ logs: AuditLogRecord[] }>('/admin/audit-logs'),
  });

  const createUserMutation = useMutation({
    mutationFn: () =>
      apiRequest('/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newName,
          email: newEmail,
          password: newPassword,
          role: newRole,
        }),
      }),
    onSuccess: async () => {
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      pushToast('success', t('admin.userCreatedToast'));
    },
    onError: (err) => pushToast('error', translateApiError(err, t, 'admin.userCreateFailedToast')),
  });

  const updateRoleMutation = useMutation({
    mutationFn: ({ id, role }: { id: string; role: CanonicalUserRole }) =>
      apiRequest(`/admin/users/${id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      pushToast('success', t('admin.roleUpdatedToast'));
    },
    onError: (err) => pushToast('error', translateApiError(err, t, 'admin.roleUpdateFailedToast')),
  });

  const updateStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'ACTIVE' | 'SUSPENDED' }) =>
      apiRequest(`/admin/users/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      pushToast('success', t('admin.statusUpdatedToast'));
    },
    onError: (err) => pushToast('error', translateApiError(err, t, 'admin.statusUpdateFailedToast')),
  });

  const createOrgMutation = useMutation({
    mutationFn: () =>
      apiRequest('/admin/organizations', {
        method: 'POST',
        body: JSON.stringify({ name: newOrgName, plan: 'ENTERPRISE', defaultLanguage: newOrgLang }),
      }),
    onSuccess: async () => {
      setNewOrgName('');
      await queryClient.invalidateQueries({ queryKey: ['admin-orgs'] });
      pushToast('success', t('admin.orgCreatedToast'));
    },
    onError: (err) => pushToast('error', translateApiError(err, t, 'admin.orgCreateFailedToast')),
  });

  const assignableRoles: CanonicalUserRole[] = isSuper
    ? ['SUPER_ADMIN', 'ORG_ADMIN', 'MANAGER_REVIEWER', 'ANALYST', 'STANDARD_USER', 'READ_ONLY_REVIEWER']
    : ['ORG_ADMIN', 'MANAGER_REVIEWER', 'ANALYST', 'STANDARD_USER', 'READ_ONLY_REVIEWER'];

  return (
    <div className="space-y-5">
      <PageHeader title={t('admin.title')} subtitle={t('admin.subtitle')} />

      {/* Tab Bar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--cg-bd)] pb-2">
        {(
          [
            { id: 'users', label: t('admin.usersTab'), Icon: Users },
            { id: 'matrix', label: t('admin.matrixTab'), Icon: Shield },
            { id: 'orgs', label: t('admin.orgsTab'), Icon: Building2 },
            { id: 'audit', label: t('admin.auditTab'), Icon: FileSearch },
          ] as const
        ).map((item) => {
          const Icon = item.Icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
 tab === item.id
 ? 'bg-[var(--cg-ac)] text-[var(--cg-acfg)]'
 : 'text-[var(--cg-mu)] hover:bg-[var(--cg-bg2)] '
 }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'users' && (
        <div className="space-y-5">
          {/* Provision New User */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createUserMutation.mutate();
            }}
            className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-4 shadow-xs"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[var(--cg-lo)]" />
              <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                {t('admin.createUser')}
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t('auth.fullName')}
                className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              />
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder={t('auth.email')}
                className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              />
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={t('admin.initialPasswordPlaceholder')}
                className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              />
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as CanonicalUserRole)}
                className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              >
                {assignableRoles.map((r) => (
                  <option key={r} value={r}>
                    {translateRole(r, t)} ({r})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={createUserMutation.isPending}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50"
            >
              {createUserMutation.isPending ? t('admin.creatingBtn') : t('admin.createUser')}
            </button>
          </form>

          {/* Users Table */}
          {usersLoading ? (
            <TableSkeleton rows={5} />
          ) : (
            <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-doc)] text-[var(--cg-mu)]">
                    <tr>
                      <th className="px-4 py-3 font-medium">{t('admin.colUser')}</th>
                      <th className="px-4 py-3 font-medium">{t('admin.userOrgCol')}</th>
                      <th className="px-4 py-3 font-medium">{t('admin.colRoleAssignment')}</th>
                      <th className="px-4 py-3 font-medium">{t('admin.userStatusCol')}</th>
                      <th className="px-4 py-3 font-medium text-end">{t('admin.userActionsCol')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--cg-bd)]">
                    {(usersData?.users || []).map((u) => {
                      const canonical = u.canonicalRole || 'STANDARD_USER';
                      return (
                        <tr key={u.id}>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-[var(--cg-fg)]">{u.name}</div>
                            <div className="text-[11px] text-[var(--cg-mu)]">{u.email}</div>
                          </td>
                          <td className="px-4 py-3 text-[var(--cg-mu)]">
                            {u.organizationName || u.organizationId || t('admin.defaultOrgFallback')}
                          </td>
                          <td className="px-4 py-3">
                            <select
                              disabled={!canManageRoles || (canonical === 'SUPER_ADMIN' && !isSuper)}
                              value={canonical}
                              onChange={(e) =>
                                updateRoleMutation.mutate({
                                  id: u.id,
                                  role: e.target.value as CanonicalUserRole,
                                })
                              }
                              className="px-2.5 py-1 text-xs rounded border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
                            >
                              {assignableRoles.map((r) => (
                                <option key={r} value={r}>
                                  {translateRole(r, t)}
                                </option>
                              ))}
                              {!assignableRoles.includes(canonical) && (
                                <option value={canonical}>{translateRole(canonical, t)}</option>
                              )}
                            </select>
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold">
                            <span
                              className={
                                u.status === 'SUSPENDED' ? 'text-[var(--cg-hi)]' : 'text-[var(--cg-lo)]'
                              }
                            >
                              {translateStatus(u.status || 'ACTIVE', t)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-end">
                            {u.id !== user?.id && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateStatusMutation.mutate({
                                    id: u.id,
                                    status: u.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED',
                                  })
                                }
                                className="text-xs font-semibold text-[var(--cg-ac)] hover:underline"
                              >
                                {u.status === 'SUSPENDED' ? t('admin.activateUser') : t('admin.suspendUser')}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'matrix' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(rolesData?.roles || []).map((r) => (
            <div
              key={r.role}
              className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 space-y-2.5 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-display font-bold text-[var(--cg-fg)]">
                  {translateRole(r.role, t)}
                </span>
                <KeyRound className="w-3.5 h-3.5 text-[var(--cg-lo)]" />
              </div>
              <div className="font-mono text-[11px] text-[var(--cg-ac)]">{r.role}</div>
              <ul className="space-y-1 text-[11px] font-mono text-[var(--cg-mu)]">
                {r.permissions.map((p) => (
                  <li key={p}>· {p}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {tab === 'orgs' && (
        <div className="space-y-4">
          {canManageOrgs && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createOrgMutation.mutate();
              }}
              className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 flex flex-wrap items-center gap-3 shadow-xs"
            >
              <input
                type="text"
                required
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder={t('admin.orgNameLabel')}
                className="flex-1 min-w-[200px] px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              />
              <select
                value={newOrgLang}
                onChange={(e) => setNewOrgLang(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.englishName}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={createOrgMutation.isPending}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50"
              >
                {t('admin.createOrg')}
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(orgsData?.organizations || []).map((org) => (
              <div
                key={org.id}
                className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 space-y-1.5 shadow-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-display font-bold text-[var(--cg-fg)]">
                    {org.name}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[var(--cg-lo)]">{org.plan}</span>
                </div>
                <div className="text-xs font-mono text-[var(--cg-mu)]">
                  {t('admin.orgMetaLine', {
                    slug: org.slug,
                    lang: org.defaultLanguage.toUpperCase(),
                    days: formatNumber(org.retentionDays, i18n.language),
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-doc)] text-[var(--cg-mu)]">
                <tr>
                  <th className="px-4 py-3 font-medium">{t('admin.timestampCol')}</th>
                  <th className="px-4 py-3 font-medium">{t('admin.actionCol')}</th>
                  <th className="px-4 py-3 font-medium">{t('admin.actorCol')}</th>
                  <th className="px-4 py-3 font-medium">{t('admin.statusCol')}</th>
                  <th className="px-4 py-3 font-medium">{t('admin.detailsCol')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cg-bd)]">
                {(auditData?.logs || []).slice(0, 60).map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2.5 font-mono text-[var(--cg-mu)] whitespace-nowrap">
                      {formatDateTime(log.createdAt, i18n.language)}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-[var(--cg-ac)]">
                      {log.action}
                    </td>
                    <td className="px-4 py-2.5">
                      {log.actorEmail || t('roles.SYSTEM')} · {translateRole(log.actorRole, t)}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold">{translateStatus(log.status, t)}</td>
                    <td className="px-4 py-2.5 text-[var(--cg-mu)] max-w-sm truncate">
                      {log.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
