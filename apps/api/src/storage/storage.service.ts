import { createHmac, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';

/** One stored file, as a listing gives it. */
export interface StoredObject {
  key: string;
  bytes: number;
  lastModified: Date;
}

/**
 * The only way the API touches document files (CLAUDE.md "Outside services"). Driver from
 * STORAGE_DRIVER:
 * - local: files under STORAGE_LOCAL_DIR on this machine (development and tests).
 * - bunny: the private Bunny Storage zone. Files are never on a public CDN path; downloads go
 *   through the API's own signed links.
 * Keys are random paths chosen by the API (never a file name a person typed).
 */
@Injectable()
export class StorageService {
  private readonly driver = env().STORAGE_DRIVER;
  private readonly logger = new Logger(StorageService.name);

  constructor(@InjectQueue(QUEUES.storage) private readonly queue: Queue) {}

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    if (this.driver === 'local') {
      const path = this.localPath(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
      return;
    }
    const res = await fetch(this.bunnyUrl(key), {
      method: 'PUT',
      headers: { AccessKey: env().BUNNY_STORAGE_KEY!, 'Content-Type': contentType },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`Storage upload failed (${res.status})`);
  }

  async get(key: string): Promise<Buffer> {
    if (this.driver === 'local') return readFile(this.localPath(key));
    const res = await fetch(this.bunnyUrl(key), {
      headers: { AccessKey: env().BUNNY_STORAGE_KEY! },
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`Storage read failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  /** Idempotent: deleting a file that is already gone is fine. */
  async delete(key: string): Promise<void> {
    if (this.driver === 'local') {
      await rm(this.localPath(key), { force: true });
      return;
    }
    const res = await fetch(this.bunnyUrl(key), {
      method: 'DELETE',
      headers: { AccessKey: env().BUNNY_STORAGE_KEY! },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok && res.status !== 404) throw new Error(`Storage delete failed (${res.status})`);
  }

  /**
   * Cleanup that must not be lost: deletes now, and when storage fails, queues a retried
   * `storage-delete` job instead of ignoring it. Never throws.
   */
  async deleteOrRetry(key: string): Promise<void> {
    try {
      await this.delete(key);
    } catch (e) {
      this.logger.warn(`storage delete failed, retrying later: ${(e as Error).message}`);
      await this.queue
        // A fresh id each time: a finished job with the same id would swallow this one, and
        // deleting twice is harmless.
        .add('storage-delete', { key }, { jobId: `storage-delete-${Date.now()}-${randomUUID()}` })
        .catch((err: Error) => this.logger.error(`could not queue storage-delete: ${err.message}`));
    }
  }

  /**
   * Every stored file under each prefix ("" for the whole zone), folder by folder. For the weekly
   * storage check; keys only, never file contents.
   */
  async list(prefixes: string[] = ['']): Promise<StoredObject[]> {
    const out: StoredObject[] = [];
    for (const prefix of prefixes) {
      if (this.driver === 'local') await this.listLocal(prefix, out);
      else await this.listBunny(prefix.replace(/\/?$/, prefix ? '/' : ''), out);
    }
    return out;
  }

  private async listLocal(prefix: string, out: StoredObject[]) {
    const root = resolve(env().STORAGE_LOCAL_DIR);
    const walk = async (dir: string) => {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch {
        return; // nothing stored under this prefix yet
      }
      for (const name of names) {
        const path = resolve(dir, name);
        const st = await stat(path);
        if (st.isDirectory()) await walk(path);
        else
          out.push({
            key: relative(root, path).split(sep).join('/'),
            bytes: st.size,
            lastModified: st.mtime,
          });
      }
    };
    await walk(prefix ? this.localPath(prefix.replace(/\/$/, '')) : root);
  }

  /** Bunny's listing: one folder per request ("/zone/path/"), with sub-folders marked. */
  private async listBunny(folder: string, out: StoredObject[]) {
    const res = await fetch(`${this.bunnyUrl(folder).replace(/\/?$/, '/')}`, {
      headers: { AccessKey: env().BUNNY_STORAGE_KEY!, Accept: 'application/json' },
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 404) return;
    if (!res.ok) throw new Error(`Storage listing failed (${res.status})`);
    const items = (await res.json()) as {
      ObjectName: string;
      IsDirectory: boolean;
      Length: number;
      LastChanged: string;
    }[];
    for (const i of items) {
      const key = `${folder}${i.ObjectName}`;
      if (i.IsDirectory) await this.listBunny(`${key}/`, out);
      else
        out.push({
          key,
          bytes: i.Length,
          // Bunny's times are UTC without a zone mark.
          lastModified: new Date(
            /Z|[+-]\d\d:?\d\d$/.test(i.LastChanged) ? i.LastChanged : `${i.LastChanged}Z`,
          ),
        });
    }
  }

  private localPath(key: string): string {
    const root = resolve(env().STORAGE_LOCAL_DIR);
    const path = resolve(root, key);
    if (!path.startsWith(root + sep)) throw new Error('Bad storage key');
    return path;
  }

  private bunnyUrl(key: string): string {
    const region = env().BUNNY_STORAGE_REGION;
    const host =
      region && region !== 'de' ? `${region}.storage.bunnycdn.com` : 'storage.bunnycdn.com';
    const path = key.split('/').map(encodeURIComponent).join('/');
    return `https://${host}/${encodeURIComponent(env().BUNNY_STORAGE_ZONE!)}/${path}`;
  }
}

/**
 * The key that signs download links. Outside development and tests BUNNY_SIGNING_KEY is required
 * (checked at boot); locally it falls back to a key derived from the access-token secret.
 */
export function signingKey(): string {
  return (
    env().BUNNY_SIGNING_KEY ??
    createHmac('sha256', env().JWT_ACCESS_SECRET).update('gaskiya:file-links').digest('hex')
  );
}
