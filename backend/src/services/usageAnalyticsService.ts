import { hasPermission, toCanonicalRole } from '../../../shared/rbac.ts';
import {
  ProviderId,
  UsageCategory,
  UsageRecord,
  UserDTO,
} from '../../../shared/types.ts';
import { DEFAULT_FX_USD_TO_INR } from '../ai/usage/costCalculator.ts';
import { BusinessRuleEngine } from '../business-rules/BusinessRuleEngine.ts';
import { db } from '../db/store.ts';

export type UsageScope = 'organization' | 'user' | 'assigned' | 'contract' | 'workspace';

export interface UsageQueryParams {
  user: UserDTO;
  scope?: UsageScope;
  contractId?: string | null;
  range?: '7d' | '30d' | '90d' | 'all' | 'custom';
  from?: string;
  to?: string;
  provider?: ProviderId | 'all';
  model?: string | 'all';
  usageCategory?: UsageCategory | 'all';
  status?: 'SUCCESS' | 'FAILED' | 'TIMEOUT' | 'all';
  search?: string;
  includeEvaluations?: boolean;
  page?: number;
  limit?: number;
}

export class UsageAccessError extends Error {
  statusCode: number;
  errorCode: string;

  constructor(message: string, statusCode = 403, errorCode = 'PERMISSION_DENIED') {
    super(message);
    this.name = 'UsageAccessError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

function resolveEffectiveUsd(u: UsageRecord): number {
  if (u.provider === 'ollama') return 0;
  if (typeof u.actualCostUsd === 'number') return u.actualCostUsd;
  if (typeof u.reportedCostUsd === 'number') return u.reportedCostUsd;
  if (typeof u.estimatedCostUsd === 'number') return u.estimatedCostUsd;
  return 0;
}

function resolveEffectiveInr(u: UsageRecord): number {
  if (u.provider === 'ollama') return 0;
  if (typeof u.actualCostInr === 'number') return u.actualCostInr;
  if (typeof u.estimatedCostInr === 'number') return u.estimatedCostInr;
  const fx = u.pricingSnapshot?.fxUsdToInr || DEFAULT_FX_USD_TO_INR;
  return Number((resolveEffectiveUsd(u) * fx).toFixed(4));
}

function normalizeDateBoundary(raw: string | undefined, endOfDay: boolean): string | null {
  if (!raw || !raw.trim()) return null;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return endOfDay ? `${s}T23:59:59.999Z` : `${s}T00:00:00.000Z`;
  }
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export async function queryUsageAnalytics(params: UsageQueryParams) {
  const { user } = params;
  const canonicalRole = toCanonicalRole(user.role);
  const canReadOrg = hasPermission(user.role, 'usage:read_org');
  const myOrg = user.organizationId || 'org-default';

  const requestedScope: UsageScope =
    params.scope ||
    (params.contractId ? 'contract' : canReadOrg ? 'organization' : 'user');

  if (requestedScope === 'organization' && !canReadOrg) {
    throw new UsageAccessError(
      'Organization-wide usage analytics requires Organization Admin permission.',
      403,
      'PERMISSION_DENIED'
    );
  }

  const [allUsage, allDocs, allAnalyses, allUsers] = await Promise.all([
    db.findAll('usage'),
    db.findAll('documents'),
    db.findAll('analyses'),
    db.findAll('users'),
  ]);

  const userById = new Map(allUsers.map((u) => [u.id, u]));
  const docById = new Map(allDocs.map((d) => [d.id, d]));
  const analysisById = new Map(allAnalyses.map((a) => [a.id, a]));
  const analysesByDocId = new Map<string, typeof allAnalyses>();
  const latestAnalysisByDocId = new Map<string, (typeof allAnalyses)[number]>();
  for (const a of allAnalyses) {
    const list = analysesByDocId.get(a.documentId) || [];
    list.push(a);
    analysesByDocId.set(a.documentId, list);
    const existing = latestAnalysisByDocId.get(a.documentId);
    if (!existing || a.createdAt > existing.createdAt) {
      latestAnalysisByDocId.set(a.documentId, a);
    }
  }

  // Validate contract scope permission if contractId provided
  if (params.contractId) {
    const targetDoc = docById.get(params.contractId);
    if (!targetDoc) {
      throw new UsageAccessError('Contract not found.', 404, 'CONTRACT_NOT_FOUND');
    }
    const access = BusinessRuleEngine.canAccessDocument(user, targetDoc, analysesByDocId.get(targetDoc.id));
    if (!access.allowed) {
      throw new UsageAccessError(access.reason, 403, access.code);
    }
  }

  // Enrich helper for resolving contractId / organizationId on legacy rows
  const resolveUsageContractId = (u: UsageRecord): string | null => {
    if (u.contractId) return u.contractId;
    if (u.analysisId) {
      const a = analysisById.get(u.analysisId);
      if (a?.documentId) return a.documentId;
    }
    return null;
  };

  const resolveUsageOrgId = (u: UsageRecord, contractId: string | null): string => {
    if (u.organizationId) return u.organizationId;
    if (contractId) {
      const d = docById.get(contractId);
      if (d?.organizationId) return d.organizationId;
    }
    const uOwner = userById.get(u.userId);
    return uOwner?.organizationId || 'org-default';
  };

  // RBAC-scoped base records
  const rbacFiltered = allUsage.filter((u) => {
    const contractId = resolveUsageContractId(u);
    const recOrg = resolveUsageOrgId(u, contractId);

    if (requestedScope === 'contract' && params.contractId) {
      return contractId === params.contractId;
    }
    if (canReadOrg) {
      if (recOrg !== myOrg) return false;
      if (requestedScope === 'user') return u.userId === user.id;
      if (requestedScope === 'assigned') {
        const doc = contractId ? docById.get(contractId) : undefined;
        return Boolean(doc && BusinessRuleEngine.isUserAssignedToDocument(user.id, doc, analysesByDocId.get(doc.id)));
      }
      if (requestedScope === 'workspace') return contractId === null;
      return true;
    }
    if (requestedScope === 'assigned') {
      if ((canonicalRole !== 'MANAGER_REVIEWER' && canonicalRole !== 'READ_ONLY_REVIEWER') || !contractId) return false;
      const doc = docById.get(contractId);
      return Boolean(
        doc &&
          (doc.organizationId || 'org-default') === myOrg &&
          BusinessRuleEngine.isUserAssignedToDocument(user.id, doc, analysesByDocId.get(doc.id))
      );
    }
    if (requestedScope === 'workspace') {
      return u.userId === user.id && contractId === null;
    }
    if (u.userId === user.id) return true;
    if (contractId && (canonicalRole === 'MANAGER_REVIEWER' || canonicalRole === 'READ_ONLY_REVIEWER')) {
      const doc = docById.get(contractId);
      return doc ? BusinessRuleEngine.canAccessDocument(user, doc, analysesByDocId.get(doc.id)).allowed : false;
    }
    return false;
  });

  // Date range filtering
  const range = params.range || 'all';
  let cutoffStart: string | null = null;
  let cutoffEnd: string | null = null;

  if (range === '7d') {
    cutoffStart = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  } else if (range === '30d') {
    cutoffStart = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
  } else if (range === '90d') {
    cutoffStart = new Date(Date.now() - 90 * 86400 * 1000).toISOString();
  } else if (range === 'custom') {
    cutoffStart = normalizeDateBoundary(params.from, false);
    cutoffEnd = normalizeDateBoundary(params.to, true);
  }
  if (params.from && !cutoffStart) cutoffStart = normalizeDateBoundary(params.from, false);
  if (params.to && !cutoffEnd) cutoffEnd = normalizeDateBoundary(params.to, true);

  const includeEvaluations = Boolean(params.includeEvaluations);
  const searchTerm = (params.search || '').trim().toLowerCase();

  const filtered = rbacFiltered.filter((u) => {
    const contractId = resolveUsageContractId(u);
    const doc = contractId ? docById.get(contractId) : undefined;
    const isEval =
      Boolean(u.isEvaluation) ||
      u.usageCategory === 'EVALUATION' ||
      (typeof u.operation === 'string' && u.operation.startsWith('eval_'));

    if (!includeEvaluations && isEval && params.usageCategory !== 'EVALUATION') {
      return false;
    }
    if (cutoffStart && u.createdAt < cutoffStart) return false;
    if (cutoffEnd && u.createdAt > cutoffEnd) return false;

    if (params.contractId && contractId !== params.contractId) return false;
    if (params.provider && params.provider !== 'all' && u.provider !== params.provider) return false;
    if (params.model && params.model !== 'all' && u.model !== params.model) return false;
    if (params.usageCategory && params.usageCategory !== 'all' && u.usageCategory !== params.usageCategory) {
      return false;
    }

    const rowStatus = u.status || 'SUCCESS';
    if (params.status && params.status !== 'all') {
      if (params.status === 'FAILED') {
        if (rowStatus !== 'FAILED' && rowStatus !== 'TIMEOUT') return false;
      } else if (rowStatus !== params.status) {
        return false;
      }
    }

    if (searchTerm) {
      const owner = userById.get(u.userId);
      const haystack = [
        doc?.originalName || 'Workspace',
        u.provider,
        u.model,
        u.requestedModel || '',
        u.operation,
        u.usageCategory,
        u.parentExecutionId || '',
        u.executionId || '',
        owner?.name || '',
        owner?.email || '',
        u.errorCode || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(searchTerm)) return false;
    }

    return true;
  });

  // Sort newest first
  filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // Group logical requests cleanly by parentExecutionId || executionId || id
  const logicalGroups = new Map<string, UsageRecord[]>();
  for (const r of filtered) {
    const key = r.parentExecutionId || r.executionId || r.id;
    const list = logicalGroups.get(key) || [];
    list.push(r);
    logicalGroups.set(key, list);
  }

  let successfulRequests = 0;
  let failedRequests = 0;
  let fallbackRequests = 0;
  for (const attempts of logicalGroups.values()) {
    const anySuccess = attempts.some((a) => (a.status || 'SUCCESS') === 'SUCCESS');
    if (anySuccess) successfulRequests += 1;
    else failedRequests += 1;
    if (attempts.some((a) => a.fallbackUsed)) fallbackRequests += 1;
  }

  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let estimatedTokens = 0;
  let unknownTokenCalls = 0;
  let estimatedTokenCalls = 0;
  let estimatedCostUsd = 0;
  let reportedCostUsd = 0;
  let actualCostUsd = 0;
  let effectiveCostUsd = 0;
  let estimatedCostInr = 0;
  let actualCostInr = 0;
  let effectiveCostInr = 0;

  const analysisIds = new Set<string>();
  const assistantKeys = new Set<string>();
  const verificationKeys = new Set<string>();
  const translationKeys = new Set<string>();

  const byProviderMap = new Map<
    string,
    {
      provider: string;
      calls: number;
      successfulCalls: number;
      failedCalls: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      costUsd: number;
      costInr: number;
    }
  >();

  const byModelMap = new Map<
    string,
    {
      provider: string;
      model: string;
      calls: number;
      successfulCalls: number;
      failedCalls: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      costUsd: number;
      costInr: number;
      avgLatencyMs: number;
      _latencySum: number;
    }
  >();

  const byContractMap = new Map<
    string,
    {
      contractId: string;
      contractName: string;
      category: string;
      riskBand: string | null;
      status: string;
      calls: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      costUsd: number;
      costInr: number;
      lastUsedAt: string;
    }
  >();

  const byOperationMap = new Map<
    string,
    {
      category: string;
      calls: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      costUsd: number;
      costInr: number;
    }
  >();

  const dailyMap = new Map<
    string,
    {
      date: string;
      tokens: number;
      estimatedTokens: number;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
      costInr: number;
      requests: number;
      failedRequests: number;
    }
  >();

  const monthlyMap = new Map<
    string,
    {
      month: string;
      tokens: number;
      costUsd: number;
      costInr: number;
      requests: number;
    }
  >();

  for (const r of filtered) {
    const rowStatus = r.status || 'SUCCESS';
    const isSuccess = rowStatus === 'SUCCESS';
    const contractId = resolveUsageContractId(r);
    const doc = contractId ? docById.get(contractId) : undefined;
    const reqKey = r.parentExecutionId || r.executionId || r.id;

    if (r.inputTokens !== null) inputTokens += r.inputTokens;
    if (r.outputTokens !== null) outputTokens += r.outputTokens;
    if (r.totalTokens !== null) totalTokens += r.totalTokens;
    else if (r.tokenSource === 'ESTIMATED' || (isSuccess && r.estimatedTokens > 0)) {
      estimatedTokenCalls += 1;
    } else {
      unknownTokenCalls += 1;
    }

    estimatedTokens += r.estimatedTokens || 0;

    const effUsd = resolveEffectiveUsd(r);
    const effInr = resolveEffectiveInr(r);
    estimatedCostUsd += r.provider === 'ollama' ? 0 : r.estimatedCostUsd ?? 0;
    reportedCostUsd += r.provider === 'ollama' ? 0 : r.reportedCostUsd ?? effUsd;
    actualCostUsd += r.provider === 'ollama' ? 0 : r.actualCostUsd ?? 0;
    effectiveCostUsd += effUsd;
    estimatedCostInr += r.provider === 'ollama' ? 0 : r.estimatedCostInr ?? 0;
    actualCostInr += r.provider === 'ollama' ? 0 : r.actualCostInr ?? 0;
    effectiveCostInr += effInr;

    if (r.analysisId) analysisIds.add(r.analysisId);
    if (r.usageCategory === 'ASSISTANT_CHAT') assistantKeys.add(reqKey);
    if (
      r.usageCategory === 'INDEPENDENT_VERIFICATION' ||
      r.usageCategory === 'THIRD_MODEL_VERIFICATION'
    ) {
      verificationKeys.add(reqKey);
    }
    if (r.usageCategory === 'TRANSLATION') translationKeys.add(reqKey);

    // By Provider
    const pEntry = byProviderMap.get(r.provider) || {
      provider: r.provider,
      calls: 0,
      successfulCalls: 0,
      failedCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      costInr: 0,
    };
    pEntry.calls += 1;
    if (isSuccess) pEntry.successfulCalls += 1;
    else pEntry.failedCalls += 1;
    pEntry.inputTokens += r.inputTokens ?? 0;
    pEntry.outputTokens += r.outputTokens ?? 0;
    pEntry.totalTokens += r.totalTokens ?? 0;
    pEntry.costUsd += effUsd;
    pEntry.costInr += effInr;
    byProviderMap.set(r.provider, pEntry);

    // By Model
    const mKey = `${r.provider}:${r.model}`;
    const mEntry = byModelMap.get(mKey) || {
      provider: r.provider,
      model: r.model,
      calls: 0,
      successfulCalls: 0,
      failedCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      costInr: 0,
      avgLatencyMs: 0,
      _latencySum: 0,
    };
    mEntry.calls += 1;
    if (isSuccess) mEntry.successfulCalls += 1;
    else mEntry.failedCalls += 1;
    mEntry.inputTokens += r.inputTokens ?? 0;
    mEntry.outputTokens += r.outputTokens ?? 0;
    mEntry.totalTokens += r.totalTokens ?? 0;
    mEntry.costUsd += effUsd;
    mEntry.costInr += effInr;
    mEntry._latencySum += r.latencyMs ?? 0;
    mEntry.avgLatencyMs = mEntry.calls > 0 ? Math.round(mEntry._latencySum / mEntry.calls) : 0;
    byModelMap.set(mKey, mEntry);

    // By Contract (or Workspace-only bucket)
    const cKey = contractId || '__WORKSPACE__';
    const latestA = contractId ? latestAnalysisByDocId.get(contractId) : undefined;
    const cEntry = byContractMap.get(cKey) || {
      contractId: cKey,
      contractName: doc ? doc.originalName : 'Workspace-Only (Non-Contract)',
      category: doc ? doc.category : 'Workspace',
      riskBand: latestA?.riskScoring?.riskBand ?? null,
      status: doc ? doc.status : 'ACTIVE',
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      costInr: 0,
      lastUsedAt: r.createdAt,
    };
    cEntry.calls += 1;
    cEntry.inputTokens += r.inputTokens ?? 0;
    cEntry.outputTokens += r.outputTokens ?? 0;
    cEntry.totalTokens += r.totalTokens ?? 0;
    cEntry.costUsd += effUsd;
    cEntry.costInr += effInr;
    if (r.createdAt > cEntry.lastUsedAt) cEntry.lastUsedAt = r.createdAt;
    byContractMap.set(cKey, cEntry);

    // By Operation Category
    const opCat = r.usageCategory || 'PRIMARY_ANALYSIS';
    const oEntry = byOperationMap.get(opCat) || {
      category: opCat,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      costInr: 0,
    };
    oEntry.calls += 1;
    oEntry.inputTokens += r.inputTokens ?? 0;
    oEntry.outputTokens += r.outputTokens ?? 0;
    oEntry.totalTokens += r.totalTokens ?? 0;
    oEntry.costUsd += effUsd;
    oEntry.costInr += effInr;
    byOperationMap.set(opCat, oEntry);

    // Daily bucket
    const dayKey = r.createdAt.slice(0, 10);
    const dEntry = dailyMap.get(dayKey) || {
      date: dayKey,
      tokens: 0,
      estimatedTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      costInr: 0,
      requests: 0,
      failedRequests: 0,
    };
    dEntry.tokens += r.totalTokens ?? 0;
    dEntry.estimatedTokens += r.estimatedTokens ?? 0;
    dEntry.inputTokens += r.inputTokens ?? 0;
    dEntry.outputTokens += r.outputTokens ?? 0;
    dEntry.costUsd += effUsd;
    dEntry.costInr += effInr;
    dEntry.requests += 1;
    if (!isSuccess) dEntry.failedRequests += 1;
    dailyMap.set(dayKey, dEntry);

    // Monthly bucket
    const monthKey = r.createdAt.slice(0, 7);
    const moEntry = monthlyMap.get(monthKey) || {
      month: monthKey,
      tokens: 0,
      costUsd: 0,
      costInr: 0,
      requests: 0,
    };
    moEntry.tokens += r.totalTokens ?? 0;
    moEntry.costUsd += effUsd;
    moEntry.costInr += effInr;
    moEntry.requests += 1;
    monthlyMap.set(monthKey, moEntry);
  }

  const byProvider = Array.from(byProviderMap.values()).map((p) => ({
    ...p,
    costUsd: Number(p.costUsd.toFixed(6)),
    costInr: Number(p.costInr.toFixed(4)),
  }));

  const byModel = Array.from(byModelMap.values())
    .map(({ _latencySum, ...m }) => ({
      ...m,
      costUsd: Number(m.costUsd.toFixed(6)),
      costInr: Number(m.costInr.toFixed(4)),
    }))
    .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens);

  const byContract = Array.from(byContractMap.values())
    .map((c) => ({
      ...c,
      costUsd: Number(c.costUsd.toFixed(6)),
      costInr: Number(c.costInr.toFixed(4)),
    }))
    .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens);

  const byOperation = Array.from(byOperationMap.values())
    .map((o) => ({
      ...o,
      costUsd: Number(o.costUsd.toFixed(6)),
      costInr: Number(o.costInr.toFixed(4)),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls);

  const dailySorted = Array.from(dailyMap.values())
    .map((d) => ({
      ...d,
      costUsd: Number(d.costUsd.toFixed(6)),
      costInr: Number(d.costInr.toFixed(4)),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const monthlyTrends = Array.from(monthlyMap.values())
    .map((m) => ({
      ...m,
      costUsd: Number(m.costUsd.toFixed(6)),
      costInr: Number(m.costInr.toFixed(4)),
    }))
    .sort((a, b) => a.month.localeCompare(b.month));

  const byMemberMap = new Map<
    string,
    {
      userId: string;
      name: string;
      email: string;
      role: string;
      calls: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      costUsd: number;
      costInr: number;
    }
  >();
  for (const r of filtered) {
    const owner = userById.get(r.userId);
    const effUsd = resolveEffectiveUsd(r);
    const effInr = resolveEffectiveInr(r);
    const entry = byMemberMap.get(r.userId) || {
      userId: r.userId,
      name: owner?.name || 'Member',
      email: owner?.email || '',
      role: toCanonicalRole(owner?.role),
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      costInr: 0,
    };
    entry.calls += 1;
    entry.inputTokens += r.inputTokens ?? 0;
    entry.outputTokens += r.outputTokens ?? 0;
    entry.totalTokens += r.totalTokens ?? 0;
    entry.costUsd += effUsd;
    entry.costInr += effInr;
    byMemberMap.set(r.userId, entry);
  }
  const byMember = Array.from(byMemberMap.values())
    .map((m) => ({
      ...m,
      costUsd: Number(m.costUsd.toFixed(6)),
      costInr: Number(m.costInr.toFixed(4)),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls);

  // Accessible contract selector options
  const accessibleDocs = allDocs.filter((d) =>
    BusinessRuleEngine.canAccessDocument(user, d, analysesByDocId.get(d.id)).allowed
  );
  const contractOptions = accessibleDocs.map((d) => ({
    id: d.id,
    name: d.originalName,
    category: d.category,
    status: d.status,
  }));

  // Pagination
  const page = Math.max(1, params.page || 1);
  const limit = Math.min(200, Math.max(1, params.limit || 50));
  const startIdx = (page - 1) * limit;
  const paginatedRaw = filtered.slice(startIdx, startIdx + limit);

  const enrichedRecords = paginatedRaw.map((r) => {
    const contractId = resolveUsageContractId(r);
    const doc = contractId ? docById.get(contractId) : undefined;
    const owner = userById.get(r.userId);
    const groupKey = r.parentExecutionId || r.executionId || r.id;
    const chain = (logicalGroups.get(groupKey) || [r]).map((c) => ({
      id: c.id,
      executionId: c.executionId ?? null,
      provider: c.provider,
      model: c.model,
      status: c.status || 'SUCCESS',
      latencyMs: c.latencyMs ?? null,
      fallbackUsed: c.fallbackUsed,
      errorCode: c.errorCode ?? null,
      errorMessage: c.errorMessage ?? null,
      createdAt: c.createdAt,
    }));

    return {
      ...r,
      contractId,
      contractName: doc ? doc.originalName : null,
      userName: owner?.name || null,
      userEmail: owner?.email || null,
      actualProvider: r.actualProvider || r.provider,
      actualModel: r.actualModel || r.model,
      requestedProvider: r.requestedProvider || r.provider,
      requestedModel: r.requestedModel || r.model,
      status: r.status || 'SUCCESS',
      effectiveCostUsd: Number(resolveEffectiveUsd(r).toFixed(6)),
      effectiveCostInr: Number(resolveEffectiveInr(r).toFixed(4)),
      retryChain: chain,
    };
  });

  const analysisCount = analysisIds.size;

  return {
    scope: requestedScope,
    range,
    fxUsdToInr: DEFAULT_FX_USD_TO_INR,
    totals: {
      inputTokens,
      outputTokens,
      totalTokens,
      estimatedTokens,
      unknownTokenCalls,
      estimatedTokenCalls,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
      reportedCostUsd: Number(effectiveCostUsd.toFixed(6)),
      actualCostUsd: Number(actualCostUsd.toFixed(6)),
      estimatedCostInr: Number(estimatedCostInr.toFixed(4)),
      actualCostInr: Number(actualCostInr.toFixed(4)),
      totalCostInr: Number(effectiveCostInr.toFixed(4)),
      costPerAnalysisUsd:
        analysisCount > 0 ? Number((effectiveCostUsd / analysisCount).toFixed(6)) : 0,
      totalRequests: logicalGroups.size,
      totalAttempts: filtered.length,
      successfulRequests,
      failedRequests,
      fallbackRequests,
      totalAnalyses: analysisCount,
      assistantRequests: assistantKeys.size,
      verificationRequests: verificationKeys.size,
      translationRequests: translationKeys.size,
    },
    byProvider,
    byModel,
    byContract,
    byOperation,
    byMember: canReadOrg ? byMember : [],
    charts: {
      overTime: dailySorted.map((d) => ({
        date: d.date,
        tokens: d.tokens,
        estimatedTokens: d.estimatedTokens,
        costUsd: d.costUsd,
        costInr: d.costInr,
        requests: d.requests,
        failedRequests: d.failedRequests,
      })),
      inOutByDay: dailySorted.map((d) => ({
        date: d.date,
        inputTokens: d.inputTokens,
        outputTokens: d.outputTokens,
      })),
      costByProvider: byProvider.map((p) => ({
        provider: p.provider,
        costUsd: p.costUsd,
        costInr: p.costInr,
        tokens: p.totalTokens,
        requests: p.calls,
      })),
      costByModel: byModel.slice(0, 10).map((m) => ({
        model: `${m.provider}:${m.model}`,
        provider: m.provider,
        costUsd: m.costUsd,
        costInr: m.costInr,
        tokens: m.totalTokens,
        requests: m.calls,
      })),
      usageByContract: byContract.slice(0, 10).map((c) => ({
        contractId: c.contractId,
        contractName: c.contractName,
        tokens: c.totalTokens,
        costUsd: c.costUsd,
        costInr: c.costInr,
        requests: c.calls,
      })),
      usageByOperation: byOperation.map((o) => ({
        category: o.category,
        tokens: o.totalTokens,
        costUsd: o.costUsd,
        costInr: o.costInr,
        requests: o.calls,
      })),
      monthlyTrends,
    },
    contractOptions,
    pagination: {
      page,
      limit,
      total: filtered.length,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    },
    records: enrichedRecords,
  };
}

export function formatUsageCsv(records: Array<Record<string, any>>): string {
  const header = [
    'Timestamp',
    'User',
    'Contract ID',
    'Contract Name',
    'Usage Category',
    'Operation',
    'Requested Provider',
    'Requested Model',
    'Actual Provider',
    'Actual Model',
    'Status',
    'Input Tokens',
    'Output Tokens',
    'Total Tokens',
    'Token Source',
    'Cost USD',
    'Cost INR',
    'Cost Source',
    'Fallback Used',
    'Latency (ms)',
    'Parent Execution ID',
    'Error Code',
  ];
  const rows: string[][] = [header];
  for (const r of records) {
    rows.push([
      r.createdAt,
      r.userEmail || r.userId,
      r.contractId || 'WORKSPACE',
      r.contractName || 'Workspace-Only',
      r.usageCategory,
      r.operation,
      r.requestedProvider || r.provider,
      r.requestedModel || r.model,
      r.actualProvider || r.provider,
      r.actualModel || r.model,
      r.status || 'SUCCESS',
      String(r.inputTokens ?? 'UNKNOWN'),
      String(r.outputTokens ?? 'UNKNOWN'),
      String(r.totalTokens ?? 'UNKNOWN'),
      r.tokenSource || 'UNKNOWN',
      String(r.effectiveCostUsd ?? 0),
      String(r.effectiveCostInr ?? 0),
      r.costSource || 'UNKNOWN',
      String(Boolean(r.fallbackUsed)),
      String(r.latencyMs ?? ''),
      r.parentExecutionId || '',
      r.errorCode || '',
    ]);
  }
  return rows
    .map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
}
