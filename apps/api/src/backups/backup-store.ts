import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { env } from '../config/env.js';

/**
 * Where backups live, apart from documents (SPEC "Backups"): BACKUP_LOCAL_DIR on this machine, or
 * the separate private Bunny backup zone. Names are flat ("gaskiya-2027-01-04.dump.enc") under
 * the "db/" folder.
 */
export class BackupStore {
  private readonly driver = env().BACKUP_DRIVER;

  async list(): Promise<string[]> {
    if (this.driver === 'local') {
      await mkdir(this.localDir(), { recursive: true });
      return (await readdir(this.localDir())).filter((n) => n.endsWith('.dump.enc')).sort();
    }
    const res = await fetch(this.bunnyUrl(''), {
      headers: { AccessKey: env().BUNNY_BACKUP_KEY!, Accept: 'application/json' },
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`Backup list failed (${res.status})`);
    const items = (await res.json()) as { ObjectName: string; IsDirectory: boolean }[];
    return items
      .filter((i) => !i.IsDirectory && i.ObjectName.endsWith('.dump.enc'))
      .map((i) => i.ObjectName)
      .sort();
  }

  async put(name: string, file: string): Promise<void> {
    if (this.driver === 'local') {
      await mkdir(this.localDir(), { recursive: true });
      await copyFile(file, this.localPath(name));
      return;
    }
    const { size } = await stat(file);
    const res = await fetch(this.bunnyUrl(name), {
      method: 'PUT',
      headers: {
        AccessKey: env().BUNNY_BACKUP_KEY!,
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(size),
      },
      body: Readable.toWeb(createReadStream(file)) as ReadableStream,
      duplex: 'half',
      signal: AbortSignal.timeout(30 * 60_000),
    } as RequestInit);
    if (!res.ok) throw new Error(`Backup upload failed (${res.status})`);
  }

  async download(name: string, dst: string): Promise<void> {
    if (this.driver === 'local') {
      await copyFile(this.localPath(name), dst);
      return;
    }
    const res = await fetch(this.bunnyUrl(name), {
      headers: { AccessKey: env().BUNNY_BACKUP_KEY! },
      signal: AbortSignal.timeout(30 * 60_000),
    });
    if (!res.ok || !res.body) throw new Error(`Backup download failed (${res.status})`);
    await writeFile(dst, Readable.fromWeb(res.body as never));
  }

  /** Idempotent: a file that is already gone is fine. */
  async delete(name: string): Promise<void> {
    if (this.driver === 'local') {
      await rm(this.localPath(name), { force: true });
      return;
    }
    const res = await fetch(this.bunnyUrl(name), {
      method: 'DELETE',
      headers: { AccessKey: env().BUNNY_BACKUP_KEY! },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok && res.status !== 404) throw new Error(`Backup delete failed (${res.status})`);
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

  private bunnyUrl(name: string): string {
    const region = env().BUNNY_BACKUP_REGION;
    const host =
      region && region !== 'de' ? `${region}.storage.bunnycdn.com` : 'storage.bunnycdn.com';
    return `https://${host}/${encodeURIComponent(env().BUNNY_BACKUP_ZONE!)}/db/${encodeURIComponent(name)}`;
  }
}
