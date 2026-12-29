// The storage driver contract (decided 30 Dec 2026): every driver behaves the same, so the API
// can move between the local folder (tests), the local Garage and Cloudflare R2. Registered by
// test/storage/storage-local.spec.ts and storage-s3.spec.ts.
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { StorageService } from '../../src/storage/storage.service.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function readAll(body: AsyncIterable<Buffer>): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of body) parts.push(c);
  return Buffer.concat(parts);
}

export function storageContract(driver: 'local' | 's3') {
  let storage: StorageService;
  let dir: string;
  const queued: unknown[] = [];
  const run = randomBytes(4).toString('hex');
  const k = (p: string) => `${run}/${p}`;

  beforeAll(async () => {
    expect(env().STORAGE_DRIVER).toBe(driver);
    storage = new StorageService({
      add: async (...a: unknown[]) => queued.push(a),
    } as unknown as Queue);
    dir = await mkdtemp(join(tmpdir(), 'gaskiya-contract-'));
  });
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  describe(`Storage driver contract: ${driver}`, () => {
    it('put and get a small file', async () => {
      await storage.put(k('a/logo.png'), Buffer.from('logo'), 'image/png');
      expect((await storage.get(k('a/logo.png'))).toString()).toBe('logo');
    });

    it('putFile and getStream move a 50 MB file intact, as a stream', async () => {
      const data = randomBytes(50 * 1024 * 1024);
      const path = join(dir, 'big');
      await writeFile(path, data);
      await storage.putFile(k('b/big'), path, 'application/pdf');
      const file = await storage.getStream(k('b/big'));
      expect(file.bytes).toBe(data.length);
      expect(sha(await readAll(file.body))).toBe(sha(data));
    }, 60_000);

    it('a missing file is an error to read', async () => {
      await expect(storage.get(k('nothing/here'))).rejects.toThrow();
      await expect(storage.getStream(k('nothing/here'))).rejects.toThrow();
    });

    it('delete is idempotent: twice, or a file that never existed', async () => {
      await storage.put(k('c/gone'), Buffer.from('x'), 'text/plain');
      await storage.delete(k('c/gone'));
      await storage.delete(k('c/gone'));
      await storage.delete(k('c/never'));
      await expect(storage.get(k('c/gone'))).rejects.toThrow();
    });

    it('list finds every file under a folder, with sizes and times, and nothing beside it', async () => {
      await storage.put(k('d/1/x'), Buffer.from('12345'), 'text/plain');
      await storage.put(k('d/1/deep/y'), Buffer.from('1'), 'text/plain');
      await storage.put(k('d/2/z'), Buffer.from('1'), 'text/plain');
      await storage.put(k('d/10/w'), Buffer.from('1'), 'text/plain');
      const got = await storage.list([k('d/1')]);
      expect(got.map((o) => o.key).sort()).toEqual([k('d/1/deep/y'), k('d/1/x')]);
      const x = got.find((o) => o.key === k('d/1/x'))!;
      expect(x.bytes).toBe(5);
      expect(Math.abs(x.lastModified.getTime() - Date.now())).toBeLessThan(5 * 60_000);
      const both = await storage.list([k('d/1'), k('d/2')]);
      expect(both).toHaveLength(3);
      expect((await storage.list([''])).some((o) => o.key === k('d/10/w'))).toBe(true);
    });

    it('deleteOrRetry deletes, and never throws', async () => {
      await storage.put(k('e/f'), Buffer.from('x'), 'text/plain');
      await storage.deleteOrRetry(k('e/f'));
      await expect(storage.get(k('e/f'))).rejects.toThrow();
    });
  });
}
