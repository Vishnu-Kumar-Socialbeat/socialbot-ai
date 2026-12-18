import '../env.js';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/bootstrap.js';

let app: INestApplication;
beforeAll(async () => {
  app = await createApp();
  await app.init();
});
afterAll(async () => app?.close());

describe('health & platform conventions', () => {
  it('GET /v1/health/ready reports dependencies and integration status without secrets', async () => {
    const res = await request(app.getHttpServer()).get('/v1/health/ready').expect(200);
    expect(res.body.checks).toEqual({ database: 'ok', redis: 'ok' });
    expect(res.body.integrations.payments).toBe('disabled');
    expect(JSON.stringify(res.body)).not.toContain('postgres://');
  });

  it('returns the standard error envelope with a request id for unknown routes', async () => {
    const res = await request(app.getHttpServer()).get('/v1/nope').expect(404);
    expect(res.body.error.code).toBe('not_found');
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('propagates a well-formed x-request-id and rejects a malformed one', async () => {
    const ok = await request(app.getHttpServer()).get('/v1/health/live').set('x-request-id', 'abc12345_test');
    expect(ok.headers['x-request-id']).toBe('abc12345_test');
    const bad = await request(app.getHttpServer()).get('/v1/health/live').set('x-request-id', '<script>');
    expect(bad.headers['x-request-id']).not.toBe('<script>');
  });

  it('sets security headers and strict CORS', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/health/live')
      .set('Origin', 'https://evil.example');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
