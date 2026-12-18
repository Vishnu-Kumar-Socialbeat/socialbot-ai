/** Test environment: dedicated test database, integrations disabled. Imported before the app. */
const defaults: Record<string, string> = {
  NODE_ENV: 'test',
  APP_ENV: 'ci',
  LOG_LEVEL: 'error',
  DATABASE_URL: 'postgres://socialbot_app:socialbot_app_dev@localhost:5432/socialbot_test',
  MIGRATION_DATABASE_URL: 'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot_test',
  REDIS_URL: 'redis://localhost:6379/15',
  WEB_ORIGIN: 'http://localhost:3000',
  API_ORIGIN: 'http://localhost:4000',
  WIDGET_ORIGIN: 'http://localhost:4100',
  SESSION_SECRET: 'test-session-secret-that-is-long-enough-123456',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  EMAIL_FROM: 'SocialBot Test <no-reply@socialbot.test>',
  EMAIL_TRANSPORT: 'memory',
  INGESTION_INLINE: 'true',
  CRAWL_ALLOW_PRIVATE: 'true',
  STORAGE_LOCAL_DIR: '/tmp/socialbot-test-storage',
};
for (const [k, v] of Object.entries(defaults)) if (!process.env[k]) process.env[k] = v;
