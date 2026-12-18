/**
 * Proactive trigger rules: pure types and evaluation, with no dependencies so the widget loader can
 * bundle it. Server-side validation lives in widget.ts (zod).
 */
export interface TriggerConditions {
  /** Empty = any page. Paths are matched against location.pathname. */
  pages: { match: 'exact' | 'prefix'; path: string }[];
  /** Seconds on the page before the prompt may show. */
  delaySeconds: number;
  /** Minimum scroll depth in percent (0 = no requirement). */
  scrollPercent: number;
  /** Minimum pages viewed in this browser tab (1 = first page). */
  minPagesViewed: number;
  /** Optional window when the prompt may show, in the business's time zone. */
  businessHours: { timezone: string; days: number[]; start: string; end: string } | null;
}

export interface PublicTrigger {
  id: string;
  message: string;
  priority: number;
  cooldownSeconds: number;
  conditions: TriggerConditions;
}

export interface TriggerContext {
  path: string;
  secondsOnPage: number;
  scrollPercent: number;
  pagesViewed: number;
  now: Date;
  /** Epoch ms of the last time each trigger was shown or dismissed. */
  lastShown: Record<string, number>;
  /** Epoch ms of the last prompt of any kind (global spacing). */
  lastAnyPrompt: number | null;
}

/** At most one proactive prompt per this interval, whatever the rules say. */
export const MIN_PROMPT_SPACING_MS = 5 * 60 * 1000;

export function pageMatches(rules: TriggerConditions['pages'], path: string) {
  if (!rules.length) return true;
  const norm = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
  const here = norm(path);
  return rules.some((r) => (r.match === 'exact' ? here === norm(r.path) : here.startsWith(norm(r.path))));
}

export function withinBusinessHours(bh: TriggerConditions['businessHours'], now: Date) {
  if (!bh) return true;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: bh.timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
  } catch {
    return false; // unknown time zone: fail closed
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  const hm = `${get('hour')}:${get('minute')}`;
  return bh.days.includes(day) && hm >= bh.start && hm < bh.end;
}

/** Returns the highest-priority rule whose conditions all hold and whose cooldown has passed. */
export function pickTrigger(rules: PublicTrigger[], ctx: TriggerContext): PublicTrigger | null {
  const now = ctx.now.getTime();
  if (ctx.lastAnyPrompt !== null && now - ctx.lastAnyPrompt < MIN_PROMPT_SPACING_MS) return null;
  const eligible = rules.filter((r) => {
    const c = r.conditions;
    const last = ctx.lastShown[r.id];
    return (
      (last === undefined || now - last >= r.cooldownSeconds * 1000) &&
      pageMatches(c.pages, ctx.path) &&
      ctx.secondsOnPage >= c.delaySeconds &&
      ctx.scrollPercent >= c.scrollPercent &&
      ctx.pagesViewed >= c.minPagesViewed &&
      withinBusinessHours(c.businessHours, ctx.now)
    );
  });
  eligible.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  return eligible[0] ?? null;
}
