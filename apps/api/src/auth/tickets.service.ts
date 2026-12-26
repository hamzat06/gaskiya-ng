import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { env } from '../config/env.js';

export const TICKET_TTL_SECONDS = 24 * 3600;

export interface VerifyTicket {
  jti: string;
  /** Set for a real new account; absent for the decoy given to an existing email (decision B). */
  userId?: string;
  /** Used only to send a fresh code to the decoy's owner; never shown. */
  email: string;
}

/**
 * The sign-up "verification ticket": an encrypted cookie that lets the code screen work before
 * the person has a session. A real ticket and a decoy are indistinguishable from outside.
 */
@Injectable()
export class TicketsService {
  private readonly key = createHash('sha256')
    .update(`gaskiya:verify-ticket:${env().JWT_REFRESH_SECRET}`)
    .digest();

  async create(ticket: Omit<VerifyTicket, 'jti'>): Promise<{ token: string; jti: string }> {
    const jti = randomUUID();
    // Same fields and sizes for real and decoy tickets, so the ciphertext length gives nothing away.
    const token = await new EncryptJWT({
      uid: ticket.userId ?? randomUUID(),
      d: ticket.userId ? 0 : 1,
      em: ticket.email,
    })
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime(`${TICKET_TTL_SECONDS}s`)
      .encrypt(this.key);
    return { token, jti };
  }

  async read(token: string | undefined): Promise<VerifyTicket | null> {
    if (!token) return null;
    try {
      const { payload } = await jwtDecrypt(token, this.key);
      if (!payload.jti || typeof payload.em !== 'string') return null;
      return {
        jti: payload.jti,
        email: payload.em,
        userId: payload.d === 0 && typeof payload.uid === 'string' ? payload.uid : undefined,
      };
    } catch {
      return null;
    }
  }
}
