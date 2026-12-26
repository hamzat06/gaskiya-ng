import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MAX_CODE_ATTEMPTS } from './limits.service.js';

export type CodePurpose = 'VERIFY' | 'RESET';
export const CODE_TTL_SECONDS: Record<CodePurpose, number> = { VERIFY: 24 * 3600, RESET: 3600 };
export type CodeCheck = 'ok' | 'invalid' | 'expired' | 'locked';

/**
 * 6-digit email codes. Stored as an HMAC (a plain hash of 6 digits is trivially reversible),
 * single-use, dead after 5 wrong tries. Issuing a new code retires the previous ones.
 */
@Injectable()
export class CodesService {
  private readonly key = createHmac('sha256', env().JWT_REFRESH_SECRET)
    .update('gaskiya:email-codes')
    .digest();

  constructor(private readonly prisma: PrismaService) {}

  private digest(userId: string, purpose: CodePurpose, code: string): Buffer {
    return createHmac('sha256', this.key).update(`${userId}:${purpose}:${code}`).digest();
  }

  async issue(userId: string, purpose: CodePurpose): Promise<string> {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const now = new Date();
    await this.prisma.unscoped.$transaction([
      this.prisma.unscoped.emailCode.updateMany({
        where: { userId, purpose, usedAt: null },
        data: { usedAt: now },
      }),
      this.prisma.unscoped.emailCode.create({
        data: {
          userId,
          purpose,
          codeHash: this.digest(userId, purpose, code).toString('hex'),
          expiresAt: new Date(now.getTime() + CODE_TTL_SECONDS[purpose] * 1000),
        },
      }),
    ]);
    return code;
  }

  async check(userId: string, purpose: CodePurpose, code: string): Promise<CodeCheck> {
    const row = await this.prisma.unscoped.emailCode.findFirst({
      where: { userId, purpose, usedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return 'invalid';
    if (row.attempts >= MAX_CODE_ATTEMPTS) return 'locked';
    if (row.expiresAt <= new Date()) return 'expired';

    const expected = Buffer.from(row.codeHash, 'hex');
    const given = this.digest(userId, purpose, code);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      const updated = await this.prisma.unscoped.emailCode.update({
        where: { id: row.id },
        data: { attempts: { increment: 1 } },
        select: { attempts: true },
      });
      return updated.attempts >= MAX_CODE_ATTEMPTS ? 'locked' : 'invalid';
    }

    // Single use, even under concurrent requests.
    const { count } = await this.prisma.unscoped.emailCode.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return count === 1 ? 'ok' : 'invalid';
  }
}
