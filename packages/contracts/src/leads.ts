import { z } from 'zod';

/** Shown next to the checkboxes in the widget; stored with every consent event. Change the version when the text changes. */
export const CONSENT_NOTICE = {
  version: 'widget-consent-2026-12-v1',
  serviceFollowup: 'You may contact me about this request.',
  marketing: 'Send me offers and updates. I can opt out any time.',
} as const;

export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'converted', 'closed'] as const;
export const LeadStatus = z.enum(LEAD_STATUSES);

/**
 * Normalises Indian and international numbers to E.164. 10-digit Indian mobiles (6–9…) get +91.
 * Returns null when the number cannot be a phone number.
 */
export function normalizePhone(raw: string): string | null {
  const s = raw.trim().replace(/[\s().-]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(s)) return s;
  if (/^[6-9]\d{9}$/.test(s)) return `+91${s}`;
  if (/^0[6-9]\d{9}$/.test(s)) return `+91${s.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(s)) return `+${s}`;
  return null;
}

const phone = z
  .string()
  .trim()
  .max(25)
  .transform((v, ctx) => {
    const n = normalizePhone(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number' });
      return z.NEVER;
    }
    return n;
  });
const email = z.email('Enter a valid email').trim().toLowerCase().max(254);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const WidgetLeadRequest = z
  .object({
    conversationId: z.uuid().optional(),
    name: optionalText(80),
    phone: phone.optional().or(z.literal('').transform(() => undefined)),
    email: email.optional().or(z.literal('').transform(() => undefined)),
    city: optionalText(80),
    pinCode: z
      .string()
      .trim()
      .regex(/^[1-9]\d{5}$/, 'Enter a 6-digit PIN code')
      .optional()
      .or(z.literal('').transform(() => undefined)),
    productInterest: optionalText(120),
    message: optionalText(500),
    callback: z.boolean().default(false),
    consent: z.object({ serviceFollowup: z.boolean(), marketing: z.boolean() }),
    noticeVersion: z.literal(CONSENT_NOTICE.version),
  })
  .superRefine((v, ctx) => {
    if (!v.phone && !v.email)
      ctx.addIssue({
        code: 'custom',
        path: ['phone'],
        message: 'Add a phone number or email so we can reach you',
      });
    if (v.callback && !v.consent.serviceFollowup)
      ctx.addIssue({
        code: 'custom',
        path: ['consent', 'serviceFollowup'],
        message: 'Please allow us to contact you about this request',
      });
  });
export type WidgetLeadRequest = z.infer<typeof WidgetLeadRequest>;

export const ListLeadsQuery = z.object({
  status: LeadStatus.optional(),
  q: z.string().trim().max(100).optional(),
  callback: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const UpdateLeadRequest = z
  .object({
    status: LeadStatus,
    ownerUserId: z.uuid().nullable(),
    name: z.string().trim().max(80).nullable(),
    city: z.string().trim().max(80).nullable(),
    productInterest: z.string().trim().max(120).nullable(),
  })
  .partial();

export const EditSummaryRequest = z.object({ content: z.string().trim().min(1).max(4000) });
export const SummaryKind = z.enum(['short', 'detailed']);

export const ConsentChangeRequest = z.object({
  purpose: z.enum(['service_followup', 'marketing']),
  granted: z.boolean(),
});

export const ExportLeadsRequest = z.object({
  status: LeadStatus.optional(),
  /** marketing: only leads whose latest marketing consent is granted. */
  purpose: z.enum(['service', 'marketing']).default('service'),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

/** Transparent initial scoring (PRD §8). No sensitive traits; every point has a stated reason. */
export const SCORE_RULES = {
  callback: { points: 40, label: 'Asked for a callback' },
  purchaseIntent: { points: 30, label: 'Said they want to buy or asked for a price/quote' },
  product: { points: 15, label: 'Named a product' },
  contact: { points: 15, label: 'Shared contact details' },
} as const;

export function scoreLead(s: {
  callback: boolean;
  purchaseIntent: boolean;
  product: boolean;
  contact: boolean;
}) {
  const rationale = (Object.keys(SCORE_RULES) as (keyof typeof SCORE_RULES)[])
    .filter((k) => s[k])
    .map((k) => ({ signal: SCORE_RULES[k].label, points: SCORE_RULES[k].points }));
  return {
    score: Math.min(
      100,
      rationale.reduce((n, r) => n + r.points, 0),
    ),
    rationale,
  };
}

/** Explicit purchase-intent phrases (English, plus common Hindi and Tamil transliterations). Visitor text only. */
const INTENT = [
  /\b(buy|purchase|order|book(ing)?|subscribe)\b/i,
  /\b(price|pricing|cost|quote|quotation|rate|emi|discount|offer)\b/i,
  /\b(kharid(na|ni)?|lena hai|kitne ka|daam|keemat)\b/i,
  /\b(vaanga(num|lam)?|vilai|evvalavu)\b/i,
];
export function hasPurchaseIntent(visitorText: string) {
  return INTENT.some((r) => r.test(visitorText));
}

/** CSV cell that spreadsheet apps will not execute as a formula (OWASP CSV injection). */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
