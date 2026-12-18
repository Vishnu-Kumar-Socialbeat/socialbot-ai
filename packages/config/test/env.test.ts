import { describe, expect, it } from 'vitest';
import { apiEnvSchema, EnvValidationError, loadEnv } from '../src/index.js';

const valid = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  WEB_ORIGIN: 'http://localhost:3000',
  API_ORIGIN: 'http://localhost:4000',
  WIDGET_ORIGIN: 'http://localhost:4100',
  SESSION_SECRET: 'x'.repeat(40),
  SMTP_HOST: 'localhost',
  EMAIL_FROM: 'SocialBot <no-reply@example.test>',
};

describe('loadEnv', () => {
  it('accepts a minimal local configuration with integrations disabled', () => {
    const env = loadEnv(apiEnvSchema, valid);
    expect(env.PAYMENTS_PROVIDER).toBe('disabled');
    expect(env.AI_CHAT_PROVIDER).toBe('disabled');
    expect(env.API_PORT).toBe(4000);
  });

  it('rejects missing required values and does not echo secrets', () => {
    try {
      loadEnv(apiEnvSchema, { ...valid, SESSION_SECRET: 'short-secret-value' });
      expect.fail('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(EnvValidationError);
      expect((e as Error).message).toContain('SESSION_SECRET');
      expect((e as Error).message).not.toContain('short-secret-value');
    }
  });

  it('requires Razorpay credentials when payments are enabled', () => {
    expect(() => loadEnv(apiEnvSchema, { ...valid, PAYMENTS_PROVIDER: 'razorpay' })).toThrow(
      /RAZORPAY_KEY_ID/,
    );
  });

  it('blocks live payment mode outside production', () => {
    expect(() =>
      loadEnv(apiEnvSchema, {
        ...valid,
        PAYMENTS_PROVIDER: 'razorpay',
        PAYMENTS_MODE: 'live',
        RAZORPAY_KEY_ID: 'rzp_live_x',
        RAZORPAY_KEY_SECRET: 's',
        RAZORPAY_WEBHOOK_SECRET: 'w',
      }),
    ).toThrow(/live payments are only allowed/);
  });

  it('requires a model id when an AI provider is enabled (no hard-coded models)', () => {
    expect(() =>
      loadEnv(apiEnvSchema, { ...valid, AI_CHAT_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k' }),
    ).toThrow(/AI_CHAT_MODEL/);
  });

  it('requires malware scanning and blocks private crawling in staging/production', () => {
    const prod = { ...valid, APP_ENV: 'staging', COOKIE_SECURE: 'true' };
    expect(() => loadEnv(apiEnvSchema, prod)).toThrow(/MALWARE_SCANNER/);
    expect(() =>
      loadEnv(apiEnvSchema, { ...prod, MALWARE_SCANNER: 'clamav', CRAWL_ALLOW_PRIVATE: 'true' }),
    ).toThrow(/CRAWL_ALLOW_PRIVATE/);
    expect(() => loadEnv(apiEnvSchema, { ...prod, MALWARE_SCANNER: 'clamav' })).toThrow(
      /DATA_ENCRYPTION_KEY/,
    );
    const key = Buffer.alloc(32, 7).toString('base64');
    expect(() =>
      loadEnv(apiEnvSchema, { ...prod, MALWARE_SCANNER: 'clamav', DATA_ENCRYPTION_KEY: 'short' }),
    ).toThrow(/32 bytes/);
    expect(() =>
      loadEnv(apiEnvSchema, { ...prod, MALWARE_SCANNER: 'clamav', DATA_ENCRYPTION_KEY: key }),
    ).not.toThrow();
  });
});
