import { Injectable } from '@nestjs/common';
import { type Seats, seatLimit } from '@gaskiya/shared';
import { AppError } from '../common/http/app-error.js';
import type { ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Seats = active members (with an open account) + pending invites that haven't expired
 * (SPEC "Pending invites count toward seats", "Deactivated members don't count").
 * Always for the request's firm: runs on the scoped client.
 */
@Injectable()
export class SeatsService {
  constructor(private readonly prisma: PrismaService) {}

  async seats(tx: ScopedTx = this.prisma.db): Promise<Seats> {
    const firm = await tx.firm.findFirstOrThrow({ select: { plan: true, signupType: true } });
    const [members, invites] = await Promise.all([
      tx.membership.count({ where: { status: 'ACTIVE', user: { status: 'ACTIVE' } } }),
      tx.invite.count({
        where: { acceptedAt: null, cancelledAt: null, expiresAt: { gt: new Date() } },
      }),
    ]);
    return { used: members + invites, limit: seatLimit(firm.plan, firm.signupType) };
  }

  /** Call inside a transaction that holds `lockFirm`. */
  async assertRoom(tx: ScopedTx, extra = 1): Promise<void> {
    const { used, limit } = await this.seats(tx);
    if (limit !== null && used + extra > limit) {
      throw new AppError(
        'SEAT_LIMIT',
        403,
        `Your firm has ${limit} seat${limit === 1 ? '' : 's'} and ${limit === 1 ? 'it is' : 'all are'} in use (members and pending invites). Remove someone or cancel an invite first.`,
      );
    }
  }
}
