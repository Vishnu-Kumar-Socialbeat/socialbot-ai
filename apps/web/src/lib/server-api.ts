import 'server-only';
import type { MeResponse } from '@socialbot/contracts';
import { cookies } from 'next/headers';
import { API_INTERNAL } from './site';

/** Server component → API with the visitor's session cookie forwarded. Never cached. */
export async function serverApi<T>(
  path: string,
): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  const jar = await cookies();
  const session = jar.get('sb_session')?.value;
  if (!session) return { ok: false, status: 401 };
  try {
    const res = await fetch(`${API_INTERNAL}/v1${path}`, {
      headers: { cookie: `sb_session=${encodeURIComponent(session)}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, data: (await res.json()) as T };
  } catch {
    return { ok: false, status: 503 };
  }
}

export const getMe = () => serverApi<MeResponse>('/me');
