import { z } from 'zod';

const IsoDay = z.iso.date();

/** Dates are calendar days in Asia/Kolkata, both inclusive. At most 366 days. */
export const AnalyticsQuery = z
  .object({
    from: IsoDay,
    to: IsoDay,
    botId: z.uuid().optional(),
  })
  .refine((q) => q.from <= q.to, { message: 'Start date must be on or before the end date', path: ['from'] })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 366, {
    message: 'Pick a range of one year or less',
    path: ['to'],
  });
export type AnalyticsQuery = z.infer<typeof AnalyticsQuery>;

/**
 * Conversion (PRD §9) = leads captured / eligible unique sessions. An eligible session is a visitor
 * session in the range in which the visitor sent at least one message. Not sales: no CRM is connected.
 */
export function conversionRate(leads: number, eligibleSessions: number): number | null {
  if (eligibleSessions <= 0) return null;
  return Math.round((leads / eligibleSessions) * 1000) / 10;
}

/** Inclusive IST day list, for filling gaps in daily series. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000)
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
