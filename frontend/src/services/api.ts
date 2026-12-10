import { setAxiosAuthToken } from './api/axios.ts';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

let memoryAuthToken: string | null = null;

export function setInMemoryToken(token: string | null) {
  memoryAuthToken = token;
  setAxiosAuthToken(token);
}



export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly requiresHumanConfirmation?: boolean;
  public readonly data?: any;

  constructor(message: string, status: number, data?: any) {
    super(message);
    this.status = status;
    this.code = data?.errorCode || data?.code;
    this.requiresHumanConfirmation = data?.requiresHumanConfirmation;
    this.data = data;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'ContractGuardAI');
  if (memoryAuthToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const message =
      (typeof data === 'object' && data?.error) ||
      (typeof data === 'string' && data) ||
      `Request failed (${res.status})`;
    throw new ApiError(message, res.status, typeof data === 'object' ? data : undefined);
  }

  return data as T;
}

export function uploadFileWithProgress<T>(
  path: string,
  formData: FormData,
  options?: {
    onProgress?: (percent: number) => void;
    signal?: AbortSignal;
  }
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}${path}`, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'ContractGuardAI');
    if (memoryAuthToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${memoryAuthToken}`);
    }

    const onAbort = () => {
      xhr.abort();
      reject(new ApiError('Upload cancelled by user', 0, { aborted: true }));
    };

    if (options?.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && options?.onProgress) {
        const pct = Math.min(95, Math.max(5, Math.round((evt.loaded / evt.total) * 90)));
        options.onProgress(pct);
      }
    };

    xhr.onload = () => {
      options?.signal?.removeEventListener('abort', onAbort);
      let parsed: any = null;
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        parsed = xhr.responseText;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        options?.onProgress?.(100);
        resolve(parsed as T);
      } else {
        const msg =
          (typeof parsed === 'object' && parsed?.error) ||
          (typeof parsed === 'string' && parsed) ||
          `Upload failed (${xhr.status})`;
        reject(new ApiError(msg, xhr.status, typeof parsed === 'object' ? parsed : undefined));
      }
    };

    xhr.onerror = () => {
      options?.signal?.removeEventListener('abort', onAbort);
      reject(new ApiError('Network error while uploading file', 0));
    };

    xhr.send(formData);
  });
}

export async function downloadAuthenticatedFile(path: string, filename: string) {
  const headers = new Headers();
  headers.set('X-Requested-With', 'ContractGuardAI');
  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }
  const res = await fetch(`${API_BASE}${path}`, {
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    throw new ApiError(`Download failed (${res.status})`, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function streamApiEvents<T = any>(
  path: string,
  options: RequestInit = {},
  onEvent?: (event: T) => void
): Promise<T | null> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'ContractGuardAI');
  headers.set('Accept', 'text/event-stream');
  if (memoryAuthToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    const message =
      (typeof data === 'object' && data?.error) ||
      (typeof data === 'string' && data) ||
      `Request failed (${res.status})`;
    throw new ApiError(message, res.status, typeof data === 'object' ? data : undefined);
  }

  if (!contentType.includes('text/event-stream') || !res.body) {
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    if (data && onEvent) onEvent(data as T);
    return (data as T) ?? null;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let lastEvent: T | null = null;
  let terminalEvent: T | null = null;

  const processFrame = (frame: string) => {
    const trimmed = frame.trim();
    if (!trimmed) return;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const rawLine of trimmed.split(/\r?\n/)) {
      if (rawLine.startsWith(':')) continue;
      if (rawLine.startsWith('event:')) {
        eventName = rawLine.slice(6).trim();
      } else if (rawLine.startsWith('data:')) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    try {
      const parsed = JSON.parse(rawData) as T;
      lastEvent = parsed;
      onEvent?.(parsed);
      if (
        eventName === 'completed' ||
        eventName === 'clarification_required' ||
        eventName === 'budget_required' ||
        eventName === 'error'
      ) {
        terminalEvent = parsed;
      }
    } catch {
      // Ignore malformed SSE payload
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: true });
      let boundaryMatch = buffer.match(/\r?\n\r?\n/);
      while (boundaryMatch && boundaryMatch.index !== undefined) {
        const frame = buffer.slice(0, boundaryMatch.index);
        buffer = buffer.slice(boundaryMatch.index + boundaryMatch[0].length);
        processFrame(frame);
        boundaryMatch = buffer.match(/\r?\n\r?\n/);
      }
    }
    if (done) break;
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    processFrame(buffer);
  }

  return terminalEvent ?? lastEvent;
}

export interface UsageQueryFilters {
  scope?: 'organization' | 'user' | 'contract' | 'workspace';
  contractId?: string;
  range?: '7d' | '30d' | '90d' | 'all' | 'custom';
  from?: string;
  to?: string;
  provider?: string;
  model?: string;
  usageCategory?: string;
  status?: string;
  search?: string;
  includeEvaluations?: boolean;
  page?: number;
  limit?: number;
}

export function buildUsageQueryString(filters: UsageQueryFilters = {}): string {
  const qs = new URLSearchParams();
  if (filters.scope) qs.set('scope', filters.scope);
  if (filters.contractId) qs.set('contractId', filters.contractId);
  if (filters.range) qs.set('range', filters.range);
  if (filters.from) qs.set('from', filters.from);
  if (filters.to) qs.set('to', filters.to);
  if (filters.provider && filters.provider !== 'all') qs.set('provider', filters.provider);
  if (filters.model && filters.model !== 'all') qs.set('model', filters.model);
  if (filters.usageCategory && filters.usageCategory !== 'all') {
    qs.set('usageCategory', filters.usageCategory);
  }
  if (filters.status && filters.status !== 'all') qs.set('status', filters.status);
  if (filters.search && filters.search.trim()) qs.set('search', filters.search.trim());
  if (filters.includeEvaluations) qs.set('includeEvaluations', 'true');
  if (filters.page) qs.set('page', String(filters.page));
  if (filters.limit) qs.set('limit', String(filters.limit));
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export function getUsageAnalytics<T = any>(filters: UsageQueryFilters = {}) {
  return apiRequest<T>(`/usage${buildUsageQueryString(filters)}`);
}

export function getContractUsage<T = any>(contractId: string, filters: UsageQueryFilters = {}) {
  return apiRequest<T>(`/usage/contracts/${contractId}${buildUsageQueryString(filters)}`);
}

export function buildUsageExportUrl(format: 'csv' | 'json', filters: UsageQueryFilters = {}): string {
  const qs = new URLSearchParams(buildUsageQueryString(filters).replace(/^\?/, ''));
  qs.set('format', format);
  return `/usage/export?${qs.toString()}`;
}

export function verifyEmail(payload: { email?: string; token: string }) {
  return apiRequest<{ ok: boolean; user: any; messageCode?: string }>('/auth/verify-email', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function resendVerification(payload: { email?: string } = {}) {
  return apiRequest<{ ok: boolean; messageCode?: string; testVerificationToken?: string }>(
    '/auth/resend-verification',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function updateContractTags(contractId: string, tags: string[]) {
  return apiRequest<{ contract: any }>(`/contracts/${contractId}/tags`, {
    method: 'PATCH',
    body: JSON.stringify({ tags }),
  });
}

export function archiveContract(contractId: string) {
  return apiRequest<{ contract: any }>(`/contracts/${contractId}/archive`, {
    method: 'POST',
  });
}

export function restoreContract(contractId: string) {
  return apiRequest<{ contract: any }>(`/contracts/${contractId}/restore`, {
    method: 'POST',
  });
}

export function compareContracts<T = any>(payload: {
  contractIdA: string;
  contractIdB: string;
  versionA?: number;
  versionB?: number;
}) {
  return apiRequest<{ comparison: T }>('/contracts/compare', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}


