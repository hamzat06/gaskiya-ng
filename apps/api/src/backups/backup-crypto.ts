import { createHmac } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { bech32 } from '@scure/base';
import { Decrypter, Encrypter, identityToRecipient } from 'age-encryption';
import { env } from '../config/env.js';

/**
 * Backup encryption (decided 30 Dec 2026): age (age-encryption.org), to a public key. The server
 * holds only the public key (BACKUP_ENCRYPTION_PUBLIC_KEY), so it can make backups but never read
 * one; the owner keeps the private key ("AGE-SECRET-KEY-1…") off Railway, and a restore asks for
 * it. Any age tool reads the files: `age -d -i key.txt gaskiya-2027-01-04.dump.age > db.dump`.
 * Streamed both ways, so a large dump never sits in memory.
 */
export const AGE_HEADER = 'age-encryption.org/v1\n';

/**
 * Development and tests only: a private key derived from JWT_ACCESS_SECRET, so local backups work
 * without setting a key. Never on staging or production (they must set the public key).
 */
export function devIdentity(): string {
  const e = env().NODE_ENV;
  if (e !== 'development' && e !== 'test')
    throw new Error('Restoring a backup needs the private key: --identity <file>');
  const seed = createHmac('sha256', env().JWT_ACCESS_SECRET).update('gaskiya:backups').digest();
  return bech32.encode('age-secret-key-', bech32.toWords(seed), false).toUpperCase();
}

/** The key every backup is encrypted to. */
export async function backupRecipient(): Promise<string> {
  return env().BACKUP_ENCRYPTION_PUBLIC_KEY ?? identityToRecipient(devIdentity());
}

/** The private key from an age key file (age-keygen's format: comments, then the key). */
export async function readIdentity(path: string): Promise<string> {
  const key = (await readFile(path, 'utf8'))
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('AGE-SECRET-KEY-'));
  if (!key) throw new Error(`No age private key (AGE-SECRET-KEY-…) in ${path}`);
  return key;
}

const toWeb = (path: string) =>
  Readable.toWeb(createReadStream(path)) as unknown as ReadableStream<Uint8Array>;
const fromWeb = (s: ReadableStream<Uint8Array>) => Readable.fromWeb(s as never);

export async function encryptFile(src: string, dst: string, recipient?: string): Promise<void> {
  const e = new Encrypter();
  e.addRecipient(recipient ?? (await backupRecipient()));
  await pipeline(fromWeb(await e.encrypt(toWeb(src))), createWriteStream(dst));
}

/** Fails, writing nothing usable, for another key or a changed or cut-short file. */
export async function decryptFile(src: string, dst: string, identity: string): Promise<void> {
  const d = new Decrypter();
  d.addIdentity(identity);
  let plain: ReadableStream<Uint8Array>;
  try {
    plain = await d.decrypt(toWeb(src));
  } catch (e) {
    if (/no identity matched/i.test((e as Error).message))
      throw new Error(
        'This backup was encrypted to another key: pass its private key with --identity <file>',
      );
    throw e;
  }
  await pipeline(fromWeb(plain), createWriteStream(dst));
}

/** True when a file is an age file: nothing else is ever uploaded as a backup. */
export async function isEncrypted(path: string): Promise<boolean> {
  const fh = await open(path, 'r');
  try {
    const head = Buffer.alloc(AGE_HEADER.length);
    await fh.read(head, 0, head.length, 0);
    return head.toString('latin1') === AGE_HEADER;
  } finally {
    await fh.close();
  }
}
