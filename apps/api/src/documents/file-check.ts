import { ALLOWED_UPLOADS } from '@gaskiya/shared';
import { fileTypeFromBuffer } from 'file-type';

export interface CheckedFile {
  ext: (typeof ALLOWED_UPLOADS)[number]['ext'];
  mime: string;
}

/**
 * Decision 2: what the file really is, from its first bytes. The name only breaks ties the bytes
 * can't (old Word files share a container format; plain text has no signature).
 */
export async function checkFile(buffer: Buffer, fileName: string): Promise<CheckedFile | null> {
  const name = fileName.toLowerCase();
  const found = await fileTypeFromBuffer(buffer);
  const allowed = (ext: string) => ALLOWED_UPLOADS.find((a) => a.ext === ext);
  if (found) {
    const ext = found.ext === 'jpeg' ? 'jpg' : found.ext;
    if (ext === 'cfb' && name.endsWith('.doc')) return { ext: 'doc', mime: allowed('doc')!.mime };
    const a = allowed(ext);
    return a && a.ext !== 'txt' && a.ext !== 'doc' ? { ext: a.ext, mime: a.mime } : null;
  }
  if (name.endsWith('.txt') && looksLikeText(buffer)) return { ext: 'txt', mime: 'text/plain' };
  return null;
}

function looksLikeText(buffer: Buffer): boolean {
  if (buffer.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, 64 * 1024));
    return true;
  } catch {
    return false;
  }
}
