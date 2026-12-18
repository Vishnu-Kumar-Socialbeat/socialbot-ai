import 'server-only';
import type { PublicPlan } from '@socialbot/contracts';
import { API_INTERNAL } from './site';

export type PlanWithTax = PublicPlan & { gstRateBps: number };

/** Plans come from the API (server-side catalogue). Returns null when the API is unreachable. */
export async function fetchPlans(): Promise<PlanWithTax[] | null> {
  try {
    const res = await fetch(`${API_INTERNAL}/v1/plans`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    return (await res.json()) as PlanWithTax[];
  } catch {
    return null;
  }
}
