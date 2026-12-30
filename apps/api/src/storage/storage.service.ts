import { createHmac, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { RequestContextStore } from '../common/context/request-context.js';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { isNotFound, s3Client } from './s3.js';

/** One stored file, as a listing gives it. */
export interface StoredObject {
  key: string;
  bytes: number;
  lastModified: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The firm a key belongs to, from its shape: "<firm id>/…" (documents, logos) or
 * "imports|exports/<firm id>/…". Null for a key of no firm's.
 */
export function firmOfKey(key: string): string | null {
  const [first = '', second = ''] = key.split('/');
  if (first === 'imports' || first === 'exports') return UUID.test(second) ? second : null;
  return UUID.test(first) ? first : null;
}

/** Thrown when code acting for one firm names another firm's file. */
export class ForeignStorageKeyError extends Error {
  constructor() {
    super('Storage key belongs to another firm');
  }
}

/** A stored file opened for reading: streamed, never held whole in memory. */
export interface StoredStream {
  body: Readable;
  bytes: number;
}

/**
 * The only way the API touches document files (CLAUDE.md "Outside services"). Driver from
 * STORAGE_DRIVER:
 * - local: files under STORAGE_LOCAL_DIR on this machine (API tests).
 * - s3: a private bucket: Cloudflare R2 on staging and production, the local Garage elsewhere.
 * - bunny: the old private Bunny Storage zone, until it is removed.
 * Files are never on a public address: downloads go through the API's own signed links.
 * Keys are random paths chosen by the API (never a file name a person typed).
 * Large files move as streams (putFile, getStream); put and get are for small ones (logos,
 * spreadsheets the API reads whole anyway).
 */
@Injectable()
export class StorageService {
  private readonly driver = env().STORAGE_DRIVER;
  private readonly logger = new Logger(StorageService.name);
  private client?: S3Client;

  constructor(@InjectQueue(QUEUES.storage) private readonly queue: Queue) {}

  /**
   * Firm isolation for files (decided 30 Dec 2026): while acting for a firm (a request or
   * runAsFirm), only that firm's keys can be read, written or deleted. System jobs with no firm
   * (the storage check, retried deletes) are not limited.
   */
  private own(key: string): string {
    const firm = RequestContextStore.firmId();
    if (firm && firmOfKey(key) !== firm) throw new ForeignStorageKeyError();
    return key;
  }

  private s3(): { client: S3Client; bucket: string } {
    const e = env();
    this.client ??= s3Client({
      endpoint: e.STORAGE_S3_ENDPOINT!,
      bucket: e.STORAGE_S3_BUCKET!,
      accessKeyId: e.STORAGE_S3_ACCESS_KEY_ID!,
      secretAccessKey: e.STORAGE_S3_SECRET_ACCESS_KEY!,
    });
    return { client: this.client, bucket: e.STORAGE_S3_BUCKET! };
  }

  /** Stores a file from disk as a stream (uploads): never read into memory. */
  async putFile(key: string, path: string, contentType: string): Promise<void> {
    this.own(key);
    const { size } = await stat(path);
    if (this.driver === 'local') {
      const dst = this.localPath(key);
      await mkdir(dirname(dst), { recursive: true });
      await copyFile(path, dst);
      return;
    }
    if (this.driver === 's3') {
      const { client, bucket } = this.s3();
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: createReadStream(path),
          ContentLength: size,
          ContentType: contentType,
        }),
      );
      return;
    }
    const res = await fetch(this.bunnyUrl(key), {
      method: 'PUT',
      headers: {
        AccessKey: env().BUNNY_STORAGE_KEY!,
        'Content-Type': contentType,
        'Content-Length': String(size),
      },
      body: Readable.toWeb(createReadStream(path)) as ReadableStream,
      duplex: 'half',
      signal: AbortSignal.timeout(300_000),
    } as RequestInit);
    if (!res.ok) throw new Error(`Storage upload failed (${res.status})`);
  }

  /** Opens a stored file as a stream (downloads, the virus scan): never read into memory. */
  async getStream(key: string): Promise<StoredStream> {
    this.own(key);
    if (this.driver === 'local') {
      const path = this.localPath(key);
      const { size } = await stat(path);
      return { body: createReadStream(path), bytes: size };
    }
    if (this.driver === 's3') {
      const { client, bucket } = this.s3();
      const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return { body: r.Body as Readable, bytes: Number(r.ContentLength ?? 0) };
    }
    const res = await fetch(this.bunnyUrl(key), {
      headers: { AccessKey: env().BUNNY_STORAGE_KEY! },
      signal: AbortSignal.timeout(300_000),
    });
    if (!res.ok || !res.body) throw new Error(`Storage read failed (${res.status})`);
    return {
      body: Readable.fromWeb(res.body as never),
      bytes: Number(res.headers.get('content-length') ?? 0),
    };
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    this.own(key);
    if (this.driver === 's3') {
      const { client, bucket } = this.s3();
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
      );
      return;
    }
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
    this.own(key);
    if (this.driver === 'local') return readFile(this.localPath(key));
    if (this.driver === 's3') {
      const { client, bucket } = this.s3();
      const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return Buffer.from(await r.Body!.transformToByteArray());
    }
    const res = await fetch(this.bunnyUrl(key), {
      headers: { AccessKey: env().BUNNY_STORAGE_KEY! },
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`Storage read failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  /** Idempotent: deleting a file that is already gone is fine. */
  async delete(key: string): Promise<void> {
    this.own(key);
    if (this.driver === 'local') {
      await rm(this.localPath(key), { force: true });
      return;
    }
    if (this.driver === 's3') {
      const { client, bucket } = this.s3();
      try {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      } catch (e) {
        if (!isNotFound(e)) throw e;
      }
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
      else if (this.driver === 's3')
        await this.listS3(prefix ? prefix.replace(/\/?$/, '/') : '', out);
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

  /** Every object under a prefix, a page (up to 1,000) at a time. */
  private async listS3(prefix: string, out: StoredObject[]) {
    const { client, bucket } = this.s3();
    let token: string | undefined;
    do {
      const page = await client.send(
        new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const o of page.Contents ?? [])
        out.push({ key: o.Key!, bytes: Number(o.Size ?? 0), lastModified: o.LastModified! });
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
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
 * The key that signs download links. Outside development and tests FILE_LINK_SIGNING_KEY is required
 * (checked at boot); locally it falls back to a key derived from the access-token secret.
 */
export function signingKey(): string {
  return (
    env().FILE_LINK_SIGNING_KEY ??
    createHmac('sha256', env().JWT_ACCESS_SECRET).update('gaskiya:file-links').digest('hex')
  );
}
