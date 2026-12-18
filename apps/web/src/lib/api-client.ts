'use client';
import type { ErrorEnvelope } from '@socialbot/contracts';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: { path: string; message: string }[] = [],
    readonly requestId?: string,
  ) {
    super(message);
  }
  fieldErrors() {
    return Object.fromEntries(this.details.map((d) => [d.path, d.message]));
  }
}

let csrf: string | null = null;
export const setCsrf = (t: string | null) => {
  csrf = t;
};

async function ensureCsrf() {
  if (csrf) return csrf;
  const res = await fetch('/api/me', { credentials: 'same-origin' });
  if (res.ok) csrf = ((await res.json()) as { csrfToken: string }).csrfToken;
  return csrf;
}

/** Browser → same-origin /api rewrite → API. Adds CSRF for writes; maps the error envelope. */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; csrf?: boolean } = {},
): Promise<T> {
  const method = init.method ?? (init.body !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && init.csrf !== false) {
    const t = await ensureCsrf();
    if (t) headers['x-csrf-token'] = t;
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network', 'Could not reach the server. Check your connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as (T & Partial<ErrorEnvelope>) | null;
  if (!res.ok) {
    const e = data?.error;
    if (e?.code === 'csrf_failed') csrf = null;
    throw new ApiError(
      res.status,
      e?.code ?? 'internal_error',
      e?.message ?? 'Something went wrong.',
      e?.details ?? [],
      e?.requestId,
    );
  }
  return data as T;
}
