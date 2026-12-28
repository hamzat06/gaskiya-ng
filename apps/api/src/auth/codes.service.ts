import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MAX_CODE_ATTEMPTS } from './limits.service.js';

export type CodePurpose = 'VERIFY' | 'RESET' | 'CHANGE_EMAIL';
export const CODE_TTL_SECONDS: Record<CodePurpose, number> = {
  VERIFY: 24 * 3600,
  RESET: 3600,
  CHANGE_EMAIL: 3600,
};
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

  /** A target (new email) is part of the hash, so a code only ever confirms the address it went to. */
  private digest(
    userId: string,
    purpose: CodePurpose,
    code: string,
    target?: string | null,
  ): Buffer {
    const bound = target
      ? `${userId}:${purpose}:${target}:${code}`
      : `${userId}:${purpose}:${code}`;
    return createHmac('sha256', this.key).update(bound).digest();
  }

  async issue(userId: string, purpose: CodePurpose, target?: string): Promise<string> {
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
          codeHash: this.digest(userId, purpose, code, target).toString('hex'),
          target: target ?? null,
          expiresAt: new Date(now.getTime() + CODE_TTL_SECONDS[purpose] * 1000),
        },
      }),
    ]);
    return code;
  }

  async check(userId: string, purpose: CodePurpose, code: string): Promise<CodeCheck> {
    return (await this.checkWithTarget(userId, purpose, code)).result;
  }

  /** Like check, and returns the address the code was issued for (CHANGE_EMAIL). */
  async checkWithTarget(
    userId: string,
    purpose: CodePurpose,
    code: string,
  ): Promise<{ result: CodeCheck; target: string | null }> {
    const out = (result: CodeCheck, target: string | null = null) => ({ result, target });
    const row = await this.prisma.unscoped.emailCode.findFirst({
      where: { userId, purpose, usedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return out('invalid');
    if (row.attempts >= MAX_CODE_ATTEMPTS) return out('locked');
    if (row.expiresAt <= new Date()) return out('expired');

    const expected = Buffer.from(row.codeHash, 'hex');
    const given = this.digest(userId, purpose, code, row.target);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      const updated = await this.prisma.unscoped.emailCode.update({
        where: { id: row.id },
        data: { attempts: { increment: 1 } },
        select: { attempts: true },
      });
      return out(updated.attempts >= MAX_CODE_ATTEMPTS ? 'locked' : 'invalid');
    }

    // Single use, even under concurrent requests.
    const { count } = await this.prisma.unscoped.emailCode.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return count === 1 ? out('ok', row.target) : out('invalid');
  }
}
