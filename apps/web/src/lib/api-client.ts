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

async function errorFrom(res: Response) {
  const data = (await res.json().catch(() => null)) as Partial<ErrorEnvelope> | null;
  const e = data?.error;
  if (e?.code === 'csrf_failed') csrf = null;
  return new ApiError(
    res.status,
    e?.code ?? 'internal_error',
    e?.message ?? 'Something went wrong.',
    e?.details ?? [],
    e?.requestId,
  );
}

/** Multipart upload (browser sets the boundary). */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const t = await ensureCsrf();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST',
      body: form,
      credentials: 'same-origin',
      headers: t ? { 'x-csrf-token': t } : {},
    });
  } catch {
    throw new ApiError(0, 'network', 'Upload failed. Check your connection and try again.');
  }
  if (!res.ok) throw await errorFrom(res);
  return (await res.json()) as T;
}

/** POST that answers with Server-Sent Events; calls onEvent for each event until the stream ends. */
export async function apiStream(
  path: string,
  body: unknown,
  onEvent: (event: string, data: unknown) => void,
  signal?: AbortSignal,
) {
  const t = await ensureCsrf();
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(t ? { 'x-csrf-token': t } : {}) },
    signal,
  });
  if (!res.ok || !res.body) throw await errorFrom(res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += value;
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = block.match(/^event: (.+)$/m)?.[1];
      const data = block.match(/^data: (.+)$/m)?.[1];
      if (ev && data) onEvent(ev, JSON.parse(data));
    }
  }
}
