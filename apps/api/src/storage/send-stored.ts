import { pipeline } from 'node:stream/promises';
import { Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { StoredStream } from './storage.service.js';

const logger = new Logger('Downloads');

/**
 * Streams a stored file to the client (decided 30 Dec 2026): the file passes through in small
 * chunks, so memory stays flat however large it is or however many download at once. Headers
 * are set by the caller first. A client that disconnects stops the read from storage; a storage
 * failure part-way cuts the response (the browser sees a failed download, never a short file
 * that looks complete, because Content-Length was sent).
 */
export async function sendStored(res: Response, file: StoredStream): Promise<void> {
  res.setHeader('Content-Length', String(file.bytes));
  res.status(200);
  try {
    await pipeline(file.body, res);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== 'ERR_STREAM_PREMATURE_CLOSE')
      logger.warn(`download stopped: ${(e as Error).name}`);
    res.destroy();
  }
}
