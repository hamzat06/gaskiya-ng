import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { HealthResponse } from '@gaskiya/shared';
import { QueueEvents, type Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { redisConnection } from '../../src/jobs/jobs.module.js';
import { QUEUES } from '../../src/jobs/queues.js';
import { redisPrefix } from '../../src/config/env.js';

let app: INestApplication;
let queue: Queue;
let events: QueueEvents;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  await app.init();
  queue = app.get<Queue>(getQueueToken(QUEUES.system));
  events = new QueueEvents(QUEUES.system, {
    connection: redisConnection(),
    prefix: redisPrefix(),
  });
  await events.waitUntilReady();
  await queue.obliterate({ force: true });
});

afterAll(async () => {
  await events?.close();
  await app?.close();
});

describe('GET /health', () => {
  it('reports database and redis up, matching the shared schema', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    const body = HealthResponse.parse(res.body);
    expect(body).toMatchObject({ status: 'ok', checks: { database: 'up', redis: 'up' } });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('needs no login and reveals no firm data', async () => {
    const res = await request(app.getHttpServer()).get('/health').set('x-firm-slug', 'somefirm');
    // databaseName only in development and test (browser checks confirm their own database).
    expect(Object.keys(res.body).sort()).toEqual(['checks', 'databaseName', 'status', 'time']);
    expect(res.body.databaseName).toMatch(/_test$/);
  });
});

describe('BullMQ test job', () => {
  it('runs the ping job through Redis and the worker', async () => {
    const job = await queue.add(
      'ping',
      { requestedAt: new Date().toISOString() },
      { jobId: 'ping-e2e-1' },
    );
    const result = await job.waitUntilFinished(events, 10_000);
    expect(result).toMatchObject({ pong: true });
  });

  it('is idempotent: the same jobId is only queued once', async () => {
    const a = await queue.add('ping', { requestedAt: 'x' }, { jobId: 'ping-e2e-2' });
    const b = await queue.add('ping', { requestedAt: 'y' }, { jobId: 'ping-e2e-2' });
    expect(b.id).toBe(a.id);
    await a.waitUntilFinished(events, 10_000);
    expect(await queue.getCompletedCount()).toBe(2);
  });

  it('applies retries with exponential backoff by default', async () => {
    const job = await queue.add('ping', { requestedAt: 'z' }, { jobId: 'ping-e2e-3' });
    expect(job.opts.attempts).toBe(5);
    expect(job.opts.backoff).toEqual({ type: 'exponential', delay: 5000 });
    await job.waitUntilFinished(events, 10_000);
  });
});

describe('Inspector when switched off (the test default)', () => {
  it('every inspector route is a plain 404', async () => {
    await request(app.getHttpServer()).get('/inspector').expect(404);
    await request(app.getHttpServer()).get('/inspector/api/entries').expect(404);
  });
});
