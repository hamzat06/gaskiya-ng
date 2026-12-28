import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.OPS_ENABLED = 'false';
  process.env.OPS_PROXY_SECRET = 'ops-proxy-secret-for-tests-0123456789abcd';
});
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { Client } from '../helpers/client.js';

let app: INestApplication;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

it('OPS_ENABLED=false: no /ops route exists, even through the console', async () => {
  const c = new Client(app);
  c.headers['x-ops-proxy'] = process.env.OPS_PROXY_SECRET!;
  for (const [method, path] of [
    ['post', '/ops/auth/login'],
    ['post', '/ops/auth/refresh'],
    ['get', '/ops/auth/me'],
    ['get', '/ops/dashboard'],
    ['get', '/ops/firms'],
    ['get', '/ops/operations'],
    ['get', '/ops/enquiries'],
    ['get', '/ops/activity'],
  ] as const) {
    const r = await c.send(method, path, method === 'post' ? {} : undefined);
    expect(r.status, `${method} ${path}`).toBe(404);
  }
});
