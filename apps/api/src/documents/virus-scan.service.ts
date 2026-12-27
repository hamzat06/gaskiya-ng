import { connect } from 'node:net';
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

  scan(file: Buffer): Promise<ScanResult> {
    const { CLAMAV_HOST, CLAMAV_PORT } = env();
    return new Promise((resolve, reject) => {
      const socket = connect({ host: CLAMAV_HOST, port: CLAMAV_PORT });
      const replies: Buffer[] = [];
      socket.setTimeout(120_000, () => socket.destroy(new Error('clamd timed out')));
      socket.on('error', reject);
      socket.on('data', (d) => replies.push(d));
      socket.on('end', () => {
        // "stream: OK", "stream: Eicar-Signature FOUND" or "... ERROR", null-terminated.
        const reply = Buffer.concat(replies).toString('utf8').replace(/\0/g, '').trim();
        const found = /^stream: (.+) FOUND$/.exec(reply);
        if (reply === 'stream: OK') resolve({ clean: true });
        else if (found) resolve({ clean: false, signature: found[1]!.slice(0, 120) });
        else reject(new Error(`clamd: ${reply.slice(0, 120) || 'no answer'}`));
      });
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        for (let i = 0; i < file.length; i += CHUNK) {
          const part = file.subarray(i, i + CHUNK);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(part.length);
          socket.write(size);
          socket.write(part);
        }
        socket.write(Buffer.alloc(4)); // a zero-length chunk ends the stream; clamd answers and closes
      });
    });
  }
}
