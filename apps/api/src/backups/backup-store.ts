import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  type S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { env } from '../config/env.js';
import { isNotFound, s3Client } from '../storage/s3.js';
import { isEncrypted } from './backup-crypto.js';

/** One stored backup. */
export interface StoredBackup {
  name: string;
  bytes: number;
  /** When it was written: the bucket lock counts from here. */
  lastModified: Date;
}

const BACKUP_FILE = /\.dump\.age$/;

/**
 * Where backups live, apart from documents (SPEC "Backups"): BACKUP_LOCAL_DIR on this machine, or
 * their own private bucket (R2 on staging and production; the local Garage elsewhere). Names are
 * flat ("gaskiya-2027-01-04.dump.age") under "db/", the folder the bucket lock covers.
 * Only age-encrypted files are ever uploaded.
 */
export class BackupStore {
  private readonly driver = env().BACKUP_DRIVER;
  private client?: S3Client;

  private s3(): { client: S3Client; bucket: string } {
    const e = env();
    this.client ??= s3Client({
      endpoint: e.BACKUP_S3_ENDPOINT!,
      bucket: e.BACKUP_S3_BUCKET!,
      accessKeyId: e.BACKUP_S3_ACCESS_KEY_ID!,
      secretAccessKey: e.BACKUP_S3_SECRET_ACCESS_KEY!,
    });
    return { client: this.client, bucket: e.BACKUP_S3_BUCKET! };
  }

  /** Every backup, oldest name first. */
  async list(): Promise<StoredBackup[]> {
    const out: StoredBackup[] = [];
    if (this.driver === 'local') {
      await mkdir(this.localDir(), { recursive: true });
      for (const name of await readdir(this.localDir())) {
        if (!BACKUP_FILE.test(name)) continue;
        const st = await stat(this.localPath(name));
        out.push({ name, bytes: st.size, lastModified: st.mtime });
      }
    } else {
      const { client, bucket } = this.s3();
      let token: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket: bucket, Prefix: 'db/', ContinuationToken: token }),
        );
        for (const o of page.Contents ?? []) {
          const name = o.Key!.slice('db/'.length);
          if (name.includes('/') || !BACKUP_FILE.test(name)) continue;
          out.push({ name, bytes: Number(o.Size ?? 0), lastModified: o.LastModified! });
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Uploads an encrypted backup, streamed (in parts when large). Refuses anything else. */
  async put(name: string, file: string): Promise<void> {
    if (!BACKUP_FILE.test(name) || !(await isEncrypted(file)))
      throw new Error('Refusing to store a backup that is not age-encrypted');
    if (this.driver === 'local') {
      await mkdir(this.localDir(), { recursive: true });
      await copyFile(file, this.localPath(name));
      return;
    }
    const { client, bucket } = this.s3();
    await new Upload({
      client,
      params: {
        Bucket: bucket,
        Key: `db/${name}`,
        Body: createReadStream(file),
        ContentType: 'application/octet-stream',
      },
      partSize: 16 * 1024 * 1024,
      queueSize: 2,
    }).done();
  }

  async download(name: string, dst: string): Promise<void> {
    if (this.driver === 'local') {
      await copyFile(this.localPath(name), dst);
      return;
    }
    const { client, bucket } = this.s3();
    const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: `db/${name}` }));
    await pipeline(r.Body as Readable, createWriteStream(dst));
  }

  /** Idempotent: a file that is already gone is fine. */
  async delete(name: string): Promise<void> {
    if (this.driver === 'local') {
      await rm(this.localPath(name), { force: true });
      return;
    }
    const { client, bucket } = this.s3();
    try {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: `db/${name}` }));
    } catch (e) {
      if (!isNotFound(e)) throw e;
    }
  }

  private localDir(): string {
    return resolve(env().BACKUP_LOCAL_DIR, 'db');
  }

  private localPath(name: string): string {
    const root = this.localDir();
    const path = resolve(root, name);
    if (!path.startsWith(root + sep)) throw new Error('Bad backup name');
    return path;
  }
}
