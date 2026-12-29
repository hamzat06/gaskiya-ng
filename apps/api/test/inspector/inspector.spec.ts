import { getQueueToken } from '@nestjs/bullmq';
import { Controller, Get, type INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { QueueEvents, type Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { redisPrefix } from '../../src/config/env.js';

// The inspector is off in tests unless switched on; these must be set before the app is imported.
const TOKEN = 'inspector-test-token-0123456789';
process.env.INSPECTOR_ENABLED = 'true';
process.env.INSPECTOR_TOKEN = TOKEN;

const { AppModule } = await import('../../src/app.module.js');
const { Public } = await import('../../src/common/auth/decorators.js');
const { RequestContextStore } = await import('../../src/common/context/request-context.js');
const { InspectorService } = await import('../../src/inspector/inspector.service.js');
const { redisConnection } = await import('../../src/jobs/jobs.module.js');
const { QUEUES } = await import('../../src/jobs/queues.js');
const { PrismaService } = await import('../../src/prisma/prisma.service.js');
const { safePath } = await import('../../src/inspector/redact.js');

const SECRET = 'Chief-Adewale-SECRET-client-detail';
const auth = { Authorization: `Basic ${Buffer.from(`x:${TOKEN}`).toString('base64')}` };

@Controller('inspector-test')
@Public()
class TestController {
  @Post('echo')
  echo() {
    return { ok: true };
  }
  @Get('boom')
  boom() {
    throw new Error('Something broke inside');
  }
}

let app: INestApplication;
let inspector: InstanceType<typeof InspectorService>;
let prisma: InstanceType<typeof PrismaService>;

/** Every stored entry as text, to prove a value never reached the table. */
async function everythingStored(): Promise<string> {
  await inspector.flush();
  const rows = await prisma.unscoped.$queryRaw<{ t: string }[]>`
    SELECT coalesce(string_agg(summary || ' ' || content::text || ' ' || coalesce(status, ''), ' '), '') AS t
    FROM inspector_entries`;
  return rows[0]!.t;
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [TestController],
  }).compile();
  app = moduleRef.createNestApplication();
  await app.init();
  inspector = app.get(InspectorService);
  prisma = app.get(PrismaService);
  await inspector.clear();
});

afterAll(async () => {
  await inspector?.clear();
  await app?.close();
});

describe('Inspector recording', () => {
  it('records a request without its body, cookies, auth header or query string', async () => {
    await request(app.getHttpServer())
      .post('/inspector-test/echo?token=abcdefghijklmnopqrstuvwxyz123456')
      .set('Cookie', `gsk_access=${SECRET}`)
      .set('Authorization', `Bearer ${SECRET}`)
      .send({ clientName: SECRET, password: 'hunter2-password' })
      .expect(201);

    const { entries } = await inspector.list({ type: 'REQUEST', limit: 10 });
    const entry = entries.find((e) => e.summary.startsWith('POST /inspector-test/echo'))!;
    expect(entry).toBeDefined();
    expect(entry.summary).toBe('POST /inspector-test/echo');
    expect(entry.status).toBe('201');
    expect(entry.content).toMatchObject({ route: '/inspector-test/echo', status: 201 });

    const stored = await everythingStored();
    for (const leak of [SECRET, 'hunter2-password', 'abcdefghijklmnopqrstuvwxyz123456', 'Bearer']) {
      expect(stored).not.toContain(leak);
    }
  });

  it('records SQL text linked to its request, never the bound values', async () => {
    // Awaited inside the context: Prisma queries run when awaited, not when built.
    await RequestContextStore.run({ requestId: 'req-sql-test' }, async () => {
      await prisma.unscoped.court.findFirst({ where: { name: SECRET } });
    });
    const { entries } = await inspector.list({ batchId: 'req-sql-test', limit: 10 });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ type: 'QUERY', summary: 'SELECT courts' });
    expect(String(entries[0]!.content.sql)).toMatch(/\$1/);
    expect(await everythingStored()).not.toContain(SECRET);
  });

  it('records a job with its timing, never its data', async () => {
    const queue = app.get<Queue>(getQueueToken(QUEUES.system));
    const events = new QueueEvents(QUEUES.system, {
      connection: redisConnection(),
      prefix: redisPrefix(),
    });
    await events.waitUntilReady();
    const job = await queue.add(
      'ping',
      { requestedAt: SECRET },
      { jobId: `ping-inspector-${Date.now()}` },
    );
    await job.waitUntilFinished(events, 10_000);
    await events.close();

    let entry;
    for (let i = 0; i < 40 && !entry; i++) {
      await new Promise((r) => setTimeout(r, 100));
      entry = (await inspector.list({ type: 'JOB', limit: 10 })).entries.find((e) =>
        e.batchId?.endsWith(job.id!),
      );
    }
    expect(entry).toMatchObject({ summary: 'system:ping', status: 'completed' });
    expect(entry!.content).toMatchObject({ attemptsMade: 1, maxAttempts: 5 });
    expect(await everythingStored()).not.toContain(SECRET);
  });

  it('records server errors with a stack trace', async () => {
    await request(app.getHttpServer()).get('/inspector-test/boom').expect(500);
    const { entries } = await inspector.list({ type: 'EXCEPTION', limit: 10 });
    expect(entries[0]).toMatchObject({ summary: 'Error: Something broke inside', status: '500' });
    expect(String(entries[0]!.content.stack)).toContain('TestController.boom');
  });

  it('does not record its own queries or the /inspector and /health routes', async () => {
    await request(app.getHttpServer()).get('/inspector/api/entries').set(auth).expect(200);
    await request(app.getHttpServer()).get('/health').expect(200);
    const stored = await everythingStored();
    expect(stored).not.toContain('inspector_entries');
    const { entries } = await inspector.list({ type: 'REQUEST', limit: 200 });
    const paths = entries.map((e) => e.summary);
    expect(paths).not.toContain('GET /inspector/api/entries');
    expect(paths).not.toContain('GET /health');
    expect(paths).toContain('GET /inspector-test/boom');
  });

  it('prunes entries older than 48 hours', async () => {
    await prisma.unscoped.inspectorEntry.create({
      data: {
        type: 'REQUEST',
        summary: 'old',
        content: {},
        createdAt: new Date(Date.now() - 49 * 3600 * 1000),
      },
    });
    expect(await inspector.prune()).toBe(1);
  });
});

describe('Inspector access', () => {
  it('asks for the token and refuses a wrong one', async () => {
    const res = await request(app.getHttpServer()).get('/inspector').expect(401);
    expect(res.headers['www-authenticate']).toContain('Basic');
    await request(app.getHttpServer())
      .get('/inspector/api/entries')
      .set(
        'Authorization',
        `Basic ${Buffer.from('x:wrong-token-wrong-token-xx').toString('base64')}`,
      )
      .expect(401);
  });

  it('serves the page and API with the token, with a strict CSP', async () => {
    const page = await request(app.getHttpServer()).get('/inspector').set(auth).expect(200);
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    expect(page.text).toContain('Gaskiya');
    await request(app.getHttpServer()).get('/inspector/app.js').set(auth).expect(200);
    await request(app.getHttpServer())
      .get('/inspector/api/entries?limit=5000')
      .set(auth)
      .expect(400);
  });

  it('Mail tab: off outside local development, and emails never reach the entries table', async () => {
    const { EmailService } = await import('../../src/notifications/email.service.js');
    const { devMailbox } = await import('../../src/inspector/dev-mailbox.js');
    await app.get(EmailService).send({
      to: 'someone@example.ng',
      email: {
        template: 'auth.verify-email',
        subject: 'Your code',
        text: '482913 is your Gaskiya code',
        html: '',
      },
    });
    const res = await request(app.getHttpServer()).get('/inspector/api/mail').set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: false, messages: [] }); // NODE_ENV=test
    expect(devMailbox.list()).toEqual([]);
    expect(await everythingStored()).not.toContain('482913');
  });

  it('the firm-scoped client cannot touch inspector entries', async () => {
    await expect(prisma.db.inspectorEntry.findMany()).rejects.toThrow(/system table/);
  });
});

describe('safePath', () => {
  it.each([
    ['/invites/accept?token=abc', '/invites/accept'],
    ['/invites/0123456789abcdefghijABCDEFGHIJ', '/invites/:redacted'],
    ['/cases/0195f2a8-7c41-7e3a-9d1b-3f2e4c5a6b7c', '/cases/0195f2a8-7c41-7e3a-9d1b-3f2e4c5a6b7c'],
    ['/health#x', '/health'],
  ])('%s -> %s', (input, out) => expect(safePath(input)).toBe(out));
});
