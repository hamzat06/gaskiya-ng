import { createHmac } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Injectable } from '@nestjs/common';
import { env } from '../config/env.js';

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
