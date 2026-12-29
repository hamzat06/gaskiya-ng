import { once } from 'node:events';
import { connect } from 'node:net';
import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { env } from '../config/env.js';

export type ScanResult = { clean: true } | { clean: false; signature: string };

/** clamd sends files in chunks; each is prefixed with its length. */
const CHUNK = 64 * 1024;

/**
 * The only code that talks to the virus scanner (CLAUDE.md "Outside services"): a clamd daemon
 * over TCP, using its INSTREAM command. clamd's StreamMaxLength must be at least the upload limit
 * (50 MB; README "Virus scanning"). Throws when clamd can't be reached or answers with an error,
 * so the scan job retries.
 */
@Injectable()
export class VirusScanService {
  get enabled(): boolean {
    return env().VIRUS_SCAN_DRIVER === 'clamav';
  }

  /**
   * Scans a file: a buffer (small imports) or a stream from storage (documents), sent to clamd
   * in 64 KB chunks as it is read, waiting whenever the socket is full, so a large file is never
   * held in memory (decided 30 Dec 2026).
   */
  scan(file: Buffer | Readable): Promise<ScanResult> {
    const { CLAMAV_HOST, CLAMAV_PORT } = env();
    return new Promise((resolve, reject) => {
      const socket = connect({ host: CLAMAV_HOST, port: CLAMAV_PORT });
      const replies: Buffer[] = [];
      let settled = false;
      const fail = (e: Error) => {
        if (settled) return;
        settled = true;
        if (!Buffer.isBuffer(file)) file.destroy();
        socket.destroy();
        reject(e);
      };
      socket.setTimeout(120_000, () => fail(new Error('clamd timed out')));
      socket.on('error', fail);
      socket.on('data', (d) => replies.push(d));
      socket.on('end', () => {
        if (settled) return;
        settled = true;
        const reply = Buffer.concat(replies).toString('utf8').replace(/\0/g, '').trim();
        const found = /^stream: (.+) FOUND$/.exec(reply);
        if (reply === 'stream: OK') resolve({ clean: true });
        else if (found) resolve({ clean: false, signature: found[1]!.slice(0, 120) });
        else reject(new Error(`clamd: ${reply.slice(0, 120) || 'no answer'}`));
      });
      socket.on('connect', () => {
        const send = async () => {
          const write = (b: Buffer) =>
            socket.write(b) ? Promise.resolve() : once(socket, 'drain').then(() => undefined);
          await write(Buffer.from('zINSTREAM\0'));
          const source: AsyncIterable<Buffer> = Buffer.isBuffer(file)
            ? (async function* () {
                yield file;
              })()
            : (file as AsyncIterable<Buffer>);
          for await (const chunk of source) {
            for (let i = 0; i < chunk.length; i += CHUNK) {
              const part = chunk.subarray(i, i + CHUNK);
              const size = Buffer.alloc(4);
              size.writeUInt32BE(part.length);
              await write(size);
              await write(part);
            }
          }
          // A zero-length chunk ends the stream; clamd answers and closes.
          await write(Buffer.alloc(4));
        };
        send().catch((e: Error) => fail(e));
      });
    });
  }
}
