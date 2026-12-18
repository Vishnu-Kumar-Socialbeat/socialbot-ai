import { z } from 'zod';

const hex = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex colour such as #2563EB')
  .transform((v) => v.toLowerCase());

/** Visual settings for the website chat widget. Every field has a safe default. */
export const BotAppearance = z.object({
  displayName: z.string().trim().min(1).max(40),
  welcome: z.string().trim().min(1).max(300),
  launcherLabel: z.string().trim().max(30),
  theme: z.enum(['light', 'dark', 'auto']),
  colors: z.object({
    primary: hex,
    primaryText: hex,
    background: hex,
    text: hex,
    botBubble: hex,
    botBubbleText: hex,
  }),
  radius: z.coerce.number().int().min(0).max(24),
  position: z.enum(['right', 'left']),
  fontFamily: z.enum(['system', 'inter', 'noto-sans', 'serif']),
  fontSize: z.coerce.number().int().min(13).max(18),
  aiDisclosure: z.string().trim().min(1).max(120),
  /** Uploaded, re-encoded images (theme_assets ids). Logo sits in the chat header; avatar on the launcher. */
  logoAssetId: z.uuid().nullable(),
  avatarAssetId: z.uuid().nullable(),
});
export type BotAppearance = z.infer<typeof BotAppearance>;

export const DEFAULT_APPEARANCE: BotAppearance = {
  displayName: 'Assistant',
  welcome: 'Hi! Ask me anything about our products and services.',
  launcherLabel: 'Chat with us',
  theme: 'light',
  colors: {
    primary: '#2563eb',
    primaryText: '#ffffff',
    background: '#ffffff',
    text: '#111827',
    botBubble: '#f3f4f6',
    botBubbleText: '#111827',
  },
  radius: 14,
  position: 'right',
  fontFamily: 'system',
  fontSize: 15,
  aiDisclosure: 'AI assistant. Answers come from this business’s own content.',
  logoAssetId: null,
  avatarAssetId: null,
};

export const ThemeAssetKind = z.enum(['logo', 'avatar']);
export const THEME_ASSET_MAX_BYTES = 2 * 1024 * 1024;

export const BotAiSettings = z.object({
  answerStyle: z.enum(['concise', 'detailed']),
  instructions: z.string().trim().max(2000),
  abstainMessage: z.string().trim().min(1).max(300),
  citeSources: z.boolean(),
});

export const UpdateDraftRequest = z
  .object({
    ai: BotAiSettings.partial(),
    appearance: BotAppearance.omit({ colors: true })
      .partial()
      .extend({ colors: BotAppearance.shape.colors.partial().optional() }),
  })
  .partial();

export const RollbackRequest = z.object({ versionId: z.uuid() });

/**
 * Accepts `example.com`, `www.example.com` or a pasted URL and returns the lower-case hostname.
 * Paths, ports, credentials and wildcards are rejected: each exact host is verified on its own.
 */
export const Hostname = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .transform((v, ctx) => {
    const raw = /^https?:\/\//i.test(v) ? v : `https://${v}`;
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Enter a domain such as www.example.com' });
      return z.NEVER;
    }
    if (u.username || u.password || u.port || (u.pathname !== '/' && u.pathname !== '') || u.search) {
      ctx.addIssue({ code: 'custom', message: 'Enter only the domain, such as www.example.com' });
      return z.NEVER;
    }
    if (u.hostname.includes('*')) {
      ctx.addIssue({ code: 'custom', message: 'Wildcards are not supported. Add each domain separately.' });
      return z.NEVER;
    }
    return u.hostname.toLowerCase().replace(/\.$/, '');
  });

export const AddDomainRequest = z.object({ botId: z.uuid(), hostname: Hostname });
export const VerifyDomainRequest = z.object({ method: z.enum(['dns_txt', 'file', 'meta']) });

export const PublicBotId = z.string().regex(/^bot_[A-Za-z0-9_-]{8,40}$/, 'Invalid assistant id');
export const VisitorId = z.string().regex(/^v_[A-Za-z0-9_-]{16,64}$/);

const safePageUrl = z.string().trim().max(2000).optional();

export const WidgetSessionRequest = z.object({
  bot: PublicBotId,
  visitorId: VisitorId.optional(),
  page: z.object({ url: safePageUrl, title: z.string().trim().max(300).optional() }).optional(),
  language: z.string().trim().max(35).optional(),
});

export const WidgetMessageRequest = z.object({
  conversationId: z.uuid().optional(),
  clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  message: z.string().trim().min(1).max(2000),
});

export const WidgetContextRequest = z.object({
  page: z.object({ url: safePageUrl, title: z.string().trim().max(300).optional() }),
});

/**
 * Removes query values and fragments that may carry personal data (tokens, emails, phone numbers).
 * Keeps UTM keys, which are marketing attribution and not personal.
 */
export function stripSensitiveUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams) if (/^utm_[a-z]+$/i.test(k)) keep.set(k, v.slice(0, 100));
    u.search = keep.toString();
    u.hash = '';
    u.username = '';
    u.password = '';
    return u.href.slice(0, 2000);
  } catch {
    return undefined;
  }
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM');

export const TriggerConditionsSchema = z.object({
  pages: z
    .array(
      z.object({
        match: z.enum(['exact', 'prefix']),
        path: z
          .string()
          .trim()
          .regex(/^\/[^\s?#]*$/, 'Paths start with / and have no query string')
          .max(300),
      }),
    )
    .max(20),
  delaySeconds: z.coerce.number().int().min(0).max(600),
  scrollPercent: z.coerce.number().int().min(0).max(100),
  minPagesViewed: z.coerce.number().int().min(1).max(20),
  businessHours: z
    .object({
      timezone: z.string().refine((tz) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'Unknown time zone'),
      days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
      start: hhmm,
      end: hhmm,
    })
    .refine((b) => b.start < b.end, { message: 'End time must be after start time', path: ['end'] })
    .nullable(),
});

export const TriggerRuleRequest = z.object({
  name: z.string().trim().min(2).max(80),
  message: z.string().trim().min(2).max(200),
  priority: z.coerce.number().int().min(1).max(1000).default(100),
  cooldownSeconds: z.coerce
    .number()
    .int()
    .min(300)
    .max(30 * 86400)
    .default(86400),
  status: z.enum(['draft', 'published', 'disabled']).default('draft'),
  conditions: TriggerConditionsSchema,
});
