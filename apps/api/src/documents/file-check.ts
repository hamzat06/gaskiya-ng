import { ALLOWED_UPLOADS } from '@gaskiya/shared';
import { createReadStream } from 'node:fs';
import { fileTypeFromFile } from 'file-type';

export interface CheckedFile {
  ext: (typeof ALLOWED_UPLOADS)[number]['ext'];
  mime: string;
}

/**
 * Decision 2: what the file really is, from its first bytes. The name only breaks ties the bytes
 * can't (old Word files share a container format; plain text has no signature).
 */
export async function checkFile(path: string, fileName: string): Promise<CheckedFile | null> {
  const name = fileName.toLowerCase();
  const found = await fileTypeFromFile(path);
  const allowed = (ext: string) => ALLOWED_UPLOADS.find((a) => a.ext === ext);
  if (found) {
    const ext = found.ext === 'jpeg' ? 'jpg' : found.ext;
    if (ext === 'cfb' && name.endsWith('.doc')) return { ext: 'doc', mime: allowed('doc')!.mime };
    const a = allowed(ext);
    return a && a.ext !== 'txt' && a.ext !== 'doc' ? { ext: a.ext, mime: a.mime } : null;
  }
  if (name.endsWith('.txt') && (await looksLikeText(path)))
    return { ext: 'txt', mime: 'text/plain' };
  return null;
}

/** No zero bytes anywhere, and the first 64 KB is valid UTF-8. Read in chunks, never whole. */
async function looksLikeText(path: string): Promise<boolean> {
  let head = Buffer.alloc(0);
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    if (chunk.includes(0)) return false;
    if (head.length < 64 * 1024) head = Buffer.concat([head, chunk]).subarray(0, 64 * 1024);
  }
  try {
    // A chunk boundary may split a character at the very end of the 64 KB: decode as a stream.
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}
