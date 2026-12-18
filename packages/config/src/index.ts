import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

/** Empty string means unset (z.coerce would turn it into 0). */
const optionalNumber = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.coerce.number().min(0).optional(),
);
const optionalSecret = z
  .string()
  .optional()
  .transform((v) => (v && v.trim().length > 0 ? v : undefined));

/** Shared by every server-side process. */
export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ENV: z.enum(['local', 'ci', 'staging', 'production']).default('local'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z.url().refine((u) => u.startsWith('postgres'), 'DATABASE_URL must be a postgres URL'),
  REDIS_URL: z.url().refine((u) => u.startsWith('redis'), 'REDIS_URL must be a redis URL'),
});

export const apiEnvSchema = baseEnvSchema.extend({
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  /** Public origin of the web app, used for CORS, email links and cookie domain checks. */
  WEB_ORIGIN: z.url(),
  /** Public origin of this API (used in emails and widget snippets). */
  API_ORIGIN: z.url(),
  /** Origin that serves widget loader/iframe. */
  WIDGET_ORIGIN: z.url(),
  /** 32+ byte secret for signing session cookies, CSRF and widget tokens. */
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  /**
   * Base64 32-byte key for encrypting lead contact fields (AES-256-GCM) and keying their lookup hashes.
   * Required in staging/production; local/ci derive one from SESSION_SECRET. Rotating it needs a re-encrypt job.
   */
  DATA_ENCRYPTION_KEY: optionalSecret.refine(
    (v) => v === undefined || Buffer.from(v, 'base64').length === 32,
    'DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded',
  ),
  COOKIE_SECURE: bool,
  /** Number of trusted proxy hops in front of the API (web rewrite + load balancer). 0 = none. */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),

  // Email (SMTP adapter). Mailpit locally. 'memory' is for automated tests only.
  EMAIL_TRANSPORT: z.enum(['smtp', 'memory']).default('smtp'),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().default(1025),
  SMTP_USER: optionalSecret,
  SMTP_PASSWORD: optionalSecret,
  SMTP_SECURE: bool,
  EMAIL_FROM: z.string().min(3),

  // Payments (Razorpay). Absent => billing checkout disabled, clearly reported by /v1/billing/status.
  PAYMENTS_PROVIDER: z.enum(['razorpay', 'disabled']).default('disabled'),
  PAYMENTS_MODE: z.enum(['test', 'live']).default('test'),
  RAZORPAY_KEY_ID: optionalSecret,
  RAZORPAY_KEY_SECRET: optionalSecret,
  RAZORPAY_WEBHOOK_SECRET: optionalSecret,
  RAZORPAY_API_BASE: z.url().default('https://api.razorpay.com/v1'),
  /** GST in basis points added to plan prices at checkout (prices are stored excluding GST). */
  GST_RATE_BPS: z.coerce.number().int().min(0).max(5000).default(1800),
  BILLING_GRACE_DAYS: z.coerce.number().int().min(0).max(60).default(7),

  // AI providers (M2). Absent => AI answering disabled.
  AI_CHAT_PROVIDER: z.enum(['anthropic', 'openai', 'gemini', 'disabled']).default('disabled'),
  AI_CHAT_MODEL: optionalSecret,
  AI_CHAT_FALLBACK_PROVIDER: z.enum(['anthropic', 'openai', 'gemini', 'none']).default('none'),
  AI_CHAT_FALLBACK_MODEL: optionalSecret,
  /** Reasoning effort for chat answers (Anthropic models that support output_config.effort). */
  AI_CHAT_EFFORT: z.enum(['low', 'medium', 'high']).default('medium'),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(8192).default(1500),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(5000).max(300000).default(60000),
  /**
   * Optional, for the analytics cost estimate only (INR per million tokens). Set from the provider's current
   * price list and your exchange rate; when unset, the dashboard shows token counts without a rupee estimate.
   */
  AI_COST_INR_PER_MTOK_INPUT: optionalNumber,
  AI_COST_INR_PER_MTOK_OUTPUT: optionalNumber,
  AI_EMBEDDING_PROVIDER: z.enum(['openai', 'gemini', 'voyage', 'disabled']).default('disabled'),
  AI_EMBEDDING_MODEL: optionalSecret,
  AI_EMBEDDING_DIMENSIONS: z.coerce
    .number()
    .int()
    .refine((v) => v === 1024, 'must be 1024: the knowledge index column is vector(1024)')
    .default(1024),
  /**
   * Semantic matches farther than this cosine distance are ignored, so unrelated questions still abstain.
   * Starting value; tune with the multilingual eval set once real embeddings are configured.
   */
  AI_SEMANTIC_MAX_DISTANCE: z.coerce.number().min(0.05).max(1.5).default(0.6),
  ANTHROPIC_API_KEY: optionalSecret,
  OPENAI_API_KEY: optionalSecret,
  OPENAI_BASE_URL: optionalSecret,
  GEMINI_API_KEY: optionalSecret,
  VOYAGE_API_KEY: optionalSecret,

  // Storage
  STORAGE_DRIVER: z.enum(['local', 'gcs']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('.data/storage'),
  GCS_BUCKET_QUARANTINE: optionalSecret,
  GCS_BUCKET_CLEAN: optionalSecret,

  // Knowledge ingestion (M2)
  /** clamav = scan every upload via clamd INSTREAM; none = local/CI only (refused in staging/production). */
  MALWARE_SCANNER: z.enum(['clamav', 'none']).default('none'),
  CLAMAV_HOST: z.string().default('localhost'),
  CLAMAV_PORT: z.coerce.number().int().default(3310),
  UPLOAD_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(100 * 1024 * 1024)
    .default(20 * 1024 * 1024),
  CRAWL_MAX_PAGES: z.coerce.number().int().min(1).max(500).default(50),
  CRAWL_USER_AGENT: z.string().default('SocialBotAI-KnowledgeCrawler/1.0'),
  /** Testing only: lets the crawler reach private/loopback hosts. Refused outside local/ci. */
  CRAWL_ALLOW_PRIVATE: bool,
  OCR_PROVIDER: z.enum(['disabled']).default('disabled'),
  /** Run ingestion jobs in-process (local dev/tests) instead of a separate worker. */
  INGESTION_INLINE: bool,
});

export type BaseEnv = z.infer<typeof baseEnvSchema>;
export type ApiEnv = z.infer<typeof apiEnvSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'EnvValidationError';
  }
}

/** Parse and validate env. Throws with a readable list of problems (never echoes values). */
export function loadEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const res = schema.safeParse(source);
  if (!res.success) {
    throw new EnvValidationError(
      res.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  const env = res.data as z.infer<S> & Partial<ApiEnv>;
  crossChecks(env);
  return env;
}

function crossChecks(env: Partial<ApiEnv>) {
  const issues: string[] = [];
  if (env.PAYMENTS_PROVIDER === 'razorpay') {
    for (const k of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'] as const) {
      if (!env[k]) issues.push(`${k}: required when PAYMENTS_PROVIDER=razorpay`);
    }
    if (env.PAYMENTS_MODE === 'live' && env.APP_ENV !== 'production') {
      issues.push('PAYMENTS_MODE: live payments are only allowed when APP_ENV=production');
    }
    if (env.RAZORPAY_KEY_ID && env.PAYMENTS_MODE === 'test' && !env.RAZORPAY_KEY_ID.startsWith('rzp_test_')) {
      issues.push('RAZORPAY_KEY_ID: test mode requires an rzp_test_ key');
    }
  }
  const keyFor: Record<string, keyof ApiEnv> = {
    anthropic: 'ANTHROPIC_API_KEY',
    openai: 'OPENAI_API_KEY',
    gemini: 'GEMINI_API_KEY',
    voyage: 'VOYAGE_API_KEY',
  };
  for (const [sel, modelKey] of [
    ['AI_CHAT_PROVIDER', 'AI_CHAT_MODEL'],
    ['AI_EMBEDDING_PROVIDER', 'AI_EMBEDDING_MODEL'],
  ] as const) {
    const p = env[sel];
    if (p && p !== 'disabled') {
      const k = keyFor[p];
      if (k && !env[k]) issues.push(`${k}: required when ${sel}=${p}`);
      if (!env[modelKey]) issues.push(`${modelKey}: required when ${sel}=${p} (no hard-coded model ids)`);
    }
  }
  if (env.EMAIL_TRANSPORT === 'memory' && (env.APP_ENV === 'production' || env.APP_ENV === 'staging'))
    issues.push('EMAIL_TRANSPORT: memory transport is not allowed in staging/production');
  const hardened = env.APP_ENV === 'production' || env.APP_ENV === 'staging';
  if (hardened && !env.DATA_ENCRYPTION_KEY)
    issues.push('DATA_ENCRYPTION_KEY: required in staging/production (lead contact encryption)');
  if (hardened && env.MALWARE_SCANNER === 'none')
    issues.push('MALWARE_SCANNER: uploads must be scanned (clamav) in staging/production');
  if (hardened && env.CRAWL_ALLOW_PRIVATE)
    issues.push('CRAWL_ALLOW_PRIVATE: not allowed in staging/production (SSRF protection)');
  if (env.STORAGE_DRIVER === 'gcs')
    for (const k of ['GCS_BUCKET_QUARANTINE', 'GCS_BUCKET_CLEAN'] as const)
      if (!env[k]) issues.push(`${k}: required when STORAGE_DRIVER=gcs`);
  if (hardened && env.STORAGE_DRIVER === 'local')
    issues.push('STORAGE_DRIVER: use gcs in staging/production (Cloud Run disks are not persistent)');
  if (env.APP_ENV === 'production' && env.COOKIE_SECURE === false)
    issues.push('COOKIE_SECURE: must be true in production');
  if (issues.length) throw new EnvValidationError(issues);
}

/** Summarise which optional integrations are configured, without exposing values. */
export function integrationStatus(env: ApiEnv) {
  return {
    payments:
      env.PAYMENTS_PROVIDER === 'disabled' ? 'disabled' : `${env.PAYMENTS_PROVIDER}:${env.PAYMENTS_MODE}`,
    aiChat: env.AI_CHAT_PROVIDER,
    aiEmbeddings: env.AI_EMBEDDING_PROVIDER,
    email: env.SMTP_HOST ? 'smtp' : 'disabled',
    storage: env.STORAGE_DRIVER,
  } as const;
}
