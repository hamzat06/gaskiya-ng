import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { env } from '../config/env.js';

/**
 * Backup files: "GSKBAK01" (8 bytes), a 12-byte IV, the AES-256-GCM ciphertext of the dump, and
 * the 16-byte tag. Streamed, so a large dump never sits in memory. A changed or truncated file
 * fails to decrypt instead of restoring something wrong.
 */
const MAGIC = Buffer.from('GSKBAK01');
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** BACKUP_ENCRYPTION_KEY; in development and tests a key derived from the token secret. */
export function backupKey(): Buffer {
  const k = env().BACKUP_ENCRYPTION_KEY;
  if (k) return Buffer.from(k, 'base64');
  const e = env().NODE_ENV;
  if (e !== 'development' && e !== 'test') throw new Error('BACKUP_ENCRYPTION_KEY is not set');
  return createHmac('sha256', env().JWT_ACCESS_SECRET).update('gaskiya:backups').digest();
}

export async function encryptFile(src: string, dst: string, key = backupKey()): Promise<void> {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const out = createWriteStream(dst);
  out.write(Buffer.concat([MAGIC, iv]));
  await pipeline(createReadStream(src), cipher, out, { end: false });
  await new Promise<void>((resolve, reject) =>
    out.end(cipher.getAuthTag(), (err?: Error | null) => (err ? reject(err) : resolve())),
  );
}

export async function decryptFile(src: string, dst: string, key = backupKey()): Promise<void> {
  const { size } = await stat(src);
  const head = MAGIC.length + IV_BYTES;
  if (size < head + TAG_BYTES) throw new Error('Not a Gaskiya backup (too short)');
  const fh = await open(src, 'r');
  const front = Buffer.alloc(head);
  const tag = Buffer.alloc(TAG_BYTES);
  try {
    await fh.read(front, 0, head, 0);
    await fh.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
  } finally {
    await fh.close();
  }
  if (!front.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not a Gaskiya backup');
  const decipher = createDecipheriv('aes-256-gcm', key, front.subarray(MAGIC.length));
  decipher.setAuthTag(tag);
  await pipeline(
    createReadStream(src, { start: head, end: size - TAG_BYTES - 1 }),
    decipher,
    createWriteStream(dst),
  );
}
