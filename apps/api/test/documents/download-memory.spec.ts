// Downloads stream (decided 30 Dec 2026): a 50 MB document goes from the bucket to the client in
// small chunks, so the API's memory stays flat, for one download or ten at once. Runs on the s3
// driver against the local Garage. A control reads the same file whole, to show the measurement
// would catch a download that loads the file into memory.
import { randomBytes } from 'node:crypto';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { join, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MAX_UPLOAD_BYTES } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { StorageService } from '../../src/storage/storage.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { useLocalS3Storage } from '../helpers/local-s3.js';

await useLocalS3Storage();

const MB = 1024 * 1024;
let app: INestApplication;
let base: string;
let dir: string;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  dir = await mkdtemp(join(tmpdir(), 'gaskiya-memory-'));
  await resetDatabase();
});

afterAll(async () => {
  await app?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

// Live memory only: garbage collected before each sample, so chunks already sent and dropped
// don't count, only what is still held.
setFlagsFromString('--expose_gc');
const gc = runInNewContext('gc') as () => void;

/** The API's memory that a whole file would land in: JS heap plus Buffers, still held. */
const used = () => {
  gc();
  const m = process.memoryUsage();
  return m.heapUsed + m.arrayBuffers;
};

/**
 * Runs `work` while sampling live memory; returns the peak rise over the start. Each sample forces
 * a full collection, which can take longer than the gap on a busy machine: the next sample waits
 * at least 4 times as long as the last one took, so sampling never takes more than a fifth of the
 * time and the downloads always make progress.
 */
async function peakRise(work: () => Promise<unknown>): Promise<number> {
  const start = used();
  let peak = start;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const sample = () => {
    if (stopped) return;
    const t = performance.now();
    peak = Math.max(peak, used());
    timer = setTimeout(sample, Math.max(25, 4 * (performance.now() - t)));
  };
  timer = setTimeout(sample, 25);
  try {
    await work();
  } finally {
    stopped = true;
    clearTimeout(timer);
  }
  return Math.max(peak, used()) - start;
}

/** Downloads like a browser: reads the response as it arrives and keeps none of it. */
function download(path: string): Promise<{ status: number; bytes: number }> {
  return new Promise((ok, fail) => {
    get(`${base}${path}`, (res) => {
      let bytes = 0;
      res.on('data', (c: Buffer) => (bytes += c.length));
      res.on('end', () => ok({ status: res.statusCode ?? 0, bytes }));
      res.on('error', fail);
    }).on('error', fail);
  });
}

async function fiftyMbDocument() {
  const h = firmHelpers(app);
  const f = await h.newFirm();
  const admin: Client = f.admin;
  const client = await admin.post('/clients', { type: 'INDIVIDUAL', name: `Client ${uniq('c')}` });
  const kase = await admin.post('/cases', {
    title: `${uniq('Case')} v State`,
    caseType: 'CIVIL',
    clientId: client.body.id,
  });
  const pdf = readFileSync(resolve(import.meta.dirname, '../fixtures/claim.pdf'));
  const up = await admin.upload(
    `/cases/${kase.body.id}/documents`,
    { docType: 'PROCESS' },
    {
      name: 'bundle.pdf',
      data: pdf,
    },
  );
  expect(up.status, JSON.stringify(up.body)).toBe(201);
  // The upload's own text job finishes first, so nothing else reads the file while it's measured.
  for (let i = 0; i < 200; i++) {
    const t = await unscoped.documentText.findUnique({ where: { documentId: up.body.id } });
    if (t && t.status !== 'PENDING') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  // The stored file becomes 50 MB (the upload limit), straight into the bucket.
  const row = await unscoped.document.findUniqueOrThrow({ where: { id: up.body.id } });
  const big = join(dir, 'big.pdf');
  await writeFile(big, Buffer.concat([pdf, randomBytes(MAX_UPLOAD_BYTES - pdf.length)]));
  await app.get(StorageService).putFile(row.storageKey, big, 'application/pdf');
  await unscoped.document.update({
    where: { id: row.id },
    data: { sizeBytes: BigInt(MAX_UPLOAD_BYTES), scanStatus: 'CLEAN' },
  });
  return { admin, id: row.id, key: row.storageKey };
}

describe('Downloads stream', () => {
  it('a 50 MB download keeps memory flat; so do 10 at once', async () => {
    const doc = await fiftyMbDocument();
    const link = async () => (await doc.admin.get(`/documents/${doc.id}/link`)).body.path as string;

    // Warm-up: the first download loads code and opens connections, which stay; not measured.
    expect((await download(await link())).bytes).toBe(MAX_UPLOAD_BYTES);

    // The lowest of three: other work in the process (a job, a timer) can add a passing spike on
    // a busy machine, but a file held whole would show its 50 MB every time.
    let single = Infinity;
    for (let i = 0; i < 3; i++) {
      const one = await link();
      let result = { status: 0, bytes: 0 };
      single = Math.min(single, await peakRise(async () => (result = await download(one))));
      expect(result).toEqual({ status: 200, bytes: MAX_UPLOAD_BYTES });
    }
    expect(single, `one download rose ${(single / MB).toFixed(1)} MB`).toBeLessThan(8 * MB);

    // Ten at once, the lowest of three: chunks in flight grow when the machine is busy (here the
    // client is in the same process), but ten files held whole would be 500 MB every time.
    let ten = Infinity;
    for (let i = 0; i < 3; i++) {
      const paths = await Promise.all(Array.from({ length: 10 }, link));
      let results: { status: number; bytes: number }[] = [];
      ten = Math.min(
        ten,
        await peakRise(async () => (results = await Promise.all(paths.map(download)))),
      );
      expect(results.every((r) => r.status === 200 && r.bytes === MAX_UPLOAD_BYTES)).toBe(true);
    }
    // Ten files of 50 MB would be 500 MB if held whole.
    expect(ten, `ten downloads rose ${(ten / MB).toFixed(1)} MB`).toBeLessThan(40 * MB);

    // Control: reading the file whole is visible to the same measurement.
    let whole: Buffer = Buffer.alloc(0);
    const buffered = await peakRise(
      async () => (whole = await app.get(StorageService).get(doc.key)),
    );
    expect(whole.length).toBe(MAX_UPLOAD_BYTES);
    expect(buffered).toBeGreaterThan(45 * MB);
    console.log(
      `memory rise: one download ${(single / MB).toFixed(1)} MB, ten at once ${(ten / MB).toFixed(1)} MB, whole-file read ${(buffered / MB).toFixed(1)} MB`,
    );
  }, 120_000);
});
