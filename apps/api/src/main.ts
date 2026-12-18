import { createApp } from './bootstrap.js';
import type { ApiEnv } from '@socialbot/config';
import { ENV } from './infra/tokens.js';

const app = await createApp();
const env = app.get<ApiEnv>(ENV);
await app.listen(env.API_PORT);
console.warn(`SocialBot API listening on :${env.API_PORT} (${env.APP_ENV})`);
