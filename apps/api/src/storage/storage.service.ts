import { createHmac, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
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
  }

  /** Opens a stored file as a stream (downloads, the virus scan): never read into memory. */
  async getStream(key: string): Promise<StoredStream> {
    this.own(key);
    if (this.driver === 'local') {
      const path = this.localPath(key);
      const { size } = await stat(path);
      return { body: createReadStream(path), bytes: size };
    }
    const { client, bucket } = this.s3();
    const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return { body: r.Body as Readable, bytes: Number(r.ContentLength ?? 0) };
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    this.own(key);
    if (this.driver === 'local') {
      const path = this.localPath(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
      return;
    }
    const { client, bucket } = this.s3();
    await client.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  async get(key: string): Promise<Buffer> {
    this.own(key);
    if (this.driver === 'local') return readFile(this.localPath(key));
    const { client, bucket } = this.s3();
    const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }

  /** Idempotent: deleting a file that is already gone is fine. */
  async delete(key: string): Promise<void> {
    this.own(key);
    if (this.driver === 'local') {
      await rm(this.localPath(key), { force: true });
      return;
    }
    const { client, bucket } = this.s3();
    try {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    } catch (e) {
      if (!isNotFound(e)) throw e;
    }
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
   * Every stored file under each prefix ("" for the whole bucket), folder by folder. For the weekly
   * storage check; keys only, never file contents.
   */
  async list(prefixes: string[] = ['']): Promise<StoredObject[]> {
    const out: StoredObject[] = [];
    for (const prefix of prefixes) {
      if (this.driver === 'local') await this.listLocal(prefix, out);
      else await this.listS3(prefix ? prefix.replace(/\/?$/, '/') : '', out);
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

  private localPath(key: string): string {
    const root = resolve(env().STORAGE_LOCAL_DIR);
    const path = resolve(root, key);
    if (!path.startsWith(root + sep)) throw new Error('Bad storage key');
    return path;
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
