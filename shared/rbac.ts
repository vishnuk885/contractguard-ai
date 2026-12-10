export type CanonicalUserRole =
  | 'SUPER_ADMIN'
  | 'ORG_ADMIN'
  | 'MANAGER_REVIEWER'
  | 'ANALYST'
  | 'STANDARD_USER'
  | 'READ_ONLY_REVIEWER';

export type LegacyUserRole = 'LEGAL_REVIEWER' | 'USER';

export type UserRole = CanonicalUserRole | LegacyUserRole;

export const CANONICAL_ROLES: CanonicalUserRole[] = [
  'SUPER_ADMIN',
  'ORG_ADMIN',
  'MANAGER_REVIEWER',
  'ANALYST',
  'STANDARD_USER',
  'READ_ONLY_REVIEWER',
];

export type Permission =
  | 'contracts:upload'
  | 'contracts:read_own'
  | 'contracts:read_org'
  | 'contracts:read_all'
  | 'contracts:edit'
  | 'contracts:delete'
  | 'nlp:analyze'
  | 'nlp:verify_entities'
  | 'language:translate'
  | 'assistant:chat'
  | 'reviews:read'
  | 'reviews:decide'
  | 'reviews:approve'
  | 'reviews:reject'
  | 'reviews:modify'
  | 'reviews:approve_critical'
  | 'reviews:assign'
  | 'reviews:request_evidence'
  | 'reports:generate'
  | 'reports:export'
  | 'billing:read'
  | 'billing:manage'
  | 'usage:read_own'
  | 'usage:read_org'
  | 'models:read'
  | 'models:manage'
  | 'evaluation:read'
  | 'audit:read_own'
  | 'audit:read_org'
  | 'audit:read_all'
  | 'admin:users'
  | 'admin:roles'
  | 'admin:orgs'
  | 'admin:system'
  | 'members.deactivate'
  | 'members.invite'
  | 'members.view'
  | 'roles.assign'
  | 'settings.manage_organization'
  | 'contracts:delete_own'
  | 'reviews:escalate'
  | 'reviews:override'
  | 'reviews:review';

export function toCanonicalRole(role?: string | null): CanonicalUserRole {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'SUPER_ADMIN';
    case 'ORG_ADMIN':
      return 'ORG_ADMIN';
    case 'MANAGER_REVIEWER':
    case 'LEGAL_REVIEWER':
      return 'MANAGER_REVIEWER';
    case 'ANALYST':
      return 'ANALYST';
    case 'READ_ONLY_REVIEWER':
      return 'READ_ONLY_REVIEWER';
    case 'STANDARD_USER':
    case 'USER':
    default:
      return 'STANDARD_USER';
  }
}

export const ROLE_DISPLAY_NAMES: Record<CanonicalUserRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  ORG_ADMIN: 'Organization Admin',
  MANAGER_REVIEWER: 'Manager / Legal Reviewer',
  ANALYST: 'Contract Analyst',
  STANDARD_USER: 'Standard User',
  READ_ONLY_REVIEWER: 'Read-Only Reviewer',
};

export const ROLE_PERMISSIONS: Record<CanonicalUserRole, Permission[]> = {
  SUPER_ADMIN: [
    'contracts:upload',
    'contracts:read_own',
    'contracts:read_org',
    'contracts:read_all',
    'contracts:edit',
    'contracts:delete',
    'nlp:analyze',
    'nlp:verify_entities',
    'language:translate',
    'assistant:chat',
    'reviews:read',
    'reviews:decide',
    'reviews:approve',
    'reviews:reject',
    'reviews:modify',
    'reviews:approve_critical',
    'reviews:assign',
    'reviews:request_evidence',
    'reports:generate',
    'reports:export',
    'billing:read',
    'billing:manage',
    'usage:read_own',
    'usage:read_org',
    'models:read',
    'models:manage',
    'evaluation:read',
    'audit:read_own',
    'audit:read_org',
    'audit:read_all',
    'admin:users',
    'admin:roles',
    'admin:orgs',
    'admin:system',
    'members.deactivate',
    'members.invite',
    'members.view',
    'settings.manage_organization',
  ],
  ORG_ADMIN: [
    'contracts:upload',
    'contracts:read_own',
    'contracts:read_org',
    'contracts:edit',
    'contracts:delete',
    'nlp:analyze',
    'nlp:verify_entities',
    'language:translate',
    'assistant:chat',
    'reviews:read',
    'reviews:decide',
    'reviews:approve',
    'reviews:reject',
    'reviews:modify',
    'reviews:approve_critical',
    'reviews:assign',
    'reviews:request_evidence',
    'reports:generate',
    'reports:export',
    'billing:read',
    'billing:manage',
    'usage:read_own',
    'usage:read_org',
    'models:read',
    'models:manage',
    'evaluation:read',
    'audit:read_own',
    'audit:read_org',
    'admin:users',
    'admin:roles',
    'members.deactivate',
    'members.invite',
    'members.view',
    'settings.manage_organization',
  ],
  MANAGER_REVIEWER: [
    'contracts:upload',
    'contracts:read_own',
    'contracts:read_org',
    'contracts:edit',
    'contracts:delete',
    'nlp:analyze',
    'nlp:verify_entities',
    'language:translate',
    'assistant:chat',
    'reviews:read',
    'reviews:decide',
    'reviews:approve',
    'reviews:reject',
    'reviews:modify',
    'reviews:approve_critical',
    'reviews:assign',
    'reviews:request_evidence',
    'reports:generate',
    'reports:export',
    'billing:read',
    'usage:read_own',
    'models:read',
    'evaluation:read',
    'audit:read_own',
    'audit:read_org',
    'reviews:escalate',
    'reviews:override',
    'reviews:review',
    'contracts:delete_own',
  ],
  ANALYST: [
    'contracts:upload',
    'contracts:read_own',
    'contracts:read_org',
    'contracts:edit',
    'nlp:analyze',
    'nlp:verify_entities',
    'language:translate',
    'assistant:chat',
    'reviews:read',
    'reviews:request_evidence',
    'reports:generate',
    'reports:export',
    'billing:read',
    'billing:manage',
    'usage:read_own',
    'models:read',
    'evaluation:read',
    'audit:read_own',
  ],
  STANDARD_USER: [
    'contracts:upload',
    'contracts:read_own',
    'contracts:edit',
    'contracts:delete',
    'nlp:analyze',
    'nlp:verify_entities',
    'language:translate',
    'assistant:chat',
    'reviews:read',
    'reviews:assign',
    'reviews:request_evidence',
    'reports:generate',
    'reports:export',
    'billing:read',
    'billing:manage',
    'usage:read_own',
    'models:read',
    'evaluation:read',
    'audit:read_own',
  ],
  READ_ONLY_REVIEWER: [
    'contracts:read_own',
    'contracts:read_org',
    'reviews:read',
    'reports:export',
    'billing:read',
    'usage:read_own',
    'audit:read_own',
  ],
};

export function getPermissionsForRole(role?: string | null): Permission[] {
  return ROLE_PERMISSIONS[toCanonicalRole(role)];
}

export type ThreeAppRole = 'STANDARD_USER' | 'LEGAL_REVIEWER' | 'ORGANIZATION_ADMIN';

export function toThreeAppRole(role?: string | null): ThreeAppRole {
  const norm = String(role || '').toUpperCase();
  if (norm === 'ORG_ADMIN' || norm === 'ORGANIZATION_ADMIN' || norm === 'SUPER_ADMIN') {
    return 'ORGANIZATION_ADMIN';
  }
  if (norm === 'LEGAL_REVIEWER' || norm === 'MANAGER_REVIEWER' || norm === 'READ_ONLY_REVIEWER') {
    return 'LEGAL_REVIEWER';
  }
  return 'STANDARD_USER';
}

export function matchesPortalRole(userRole: string | undefined | null, portalRole: string): boolean {
  return toThreeAppRole(userRole) === toThreeAppRole(portalRole);
}

const PERMISSION_ALIASES: Record<string, string> = {
  'contracts.view_own': 'contracts:read_own',
  'contracts.view_assigned': 'contracts:read_own',
  'contracts.view_organization': 'contracts:read_org',
  'contracts.upload': 'contracts:upload',
  'contracts.analyze': 'nlp:analyze',
  'contracts.edit_own': 'contracts:edit',
  'contracts.delete_own': 'contracts:delete',
  'assistant.use': 'assistant:chat',
  'assistant.view_history': 'assistant:chat',
  'reviews.view_assigned': 'reviews:read',
  'reviews.view_organization': 'reviews:read',
  'reviews.assign': 'reviews:assign',
  'reviews.approve': 'reviews:approve',
  'reviews.reject': 'reviews:reject',
  'reviews.modify': 'reviews:modify',
  'reviews.override': 'reviews:override',
  'reviews.request_evidence': 'reviews:request_evidence',
  'reviews.escalate': 'reviews:escalate',
  'reports.view_own': 'reports:export',
  'reports.view_assigned': 'reports:export',
  'reports.view_organization': 'reports:export',
  'reports.export': 'reports:export',
  'usage.view_own': 'usage:read_own',
  'usage.view_assigned': 'usage:read_own',
  'usage.view_organization': 'usage:read_org',
  'usage.view_costs': 'usage:read_own',
  'billing.view_own': 'billing:read',
  'billing.view_organization': 'billing:read',
  'billing.manage': 'billing:manage',
  'members.view': 'members:view',
  'members.invite': 'members:invite',
  'members.update': 'admin:users',
  'members.deactivate': 'members:deactivate',
  'roles.view': 'admin:roles',
  'roles.assign': 'admin:roles',
  'roles.update': 'admin:roles',
  'audit.view_organization': 'audit:read_org',
  'settings.view_own': 'audit:read_own',
  'settings.manage_organization': 'settings:manage_organization',
};

export function hasPermission(role: string | null | undefined, permission: Permission | string): boolean {
  const perms = getPermissionsForRole(role);
  const rawKey = String(permission).trim();
  const aliased = PERMISSION_ALIASES[rawKey] || rawKey;
  const target = aliased.replace(/\./g, ':');
  return perms.some((p) => {
    const pStr = String(p).replace(/\./g, ':');
    return pStr === target || (target === 'contracts:delete' && pStr === 'contracts:delete_own');
  });
}

export function isOrgWideReader(role?: string | null): boolean {
  const c = toCanonicalRole(role);
  return c === 'SUPER_ADMIN' || c === 'ORG_ADMIN' || c === 'MANAGER_REVIEWER' || c === 'ANALYST' || c === 'READ_ONLY_REVIEWER';
}

export function isGlobalAdmin(role?: string | null): boolean {
  return toCanonicalRole(role) === 'SUPER_ADMIN';
}

export function isOrganizationAdmin(role?: string | null): boolean {
  const c = toCanonicalRole(role);
  return c === 'ORG_ADMIN' || c === 'SUPER_ADMIN';
}
