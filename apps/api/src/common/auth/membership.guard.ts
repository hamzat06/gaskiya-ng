import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RequestContextStore } from '../context/request-context.js';
import { AppError, Errors } from '../http/app-error.js';
import { ALLOW_CLOSED_FIRM, IS_PUBLIC, NO_FIRM } from './decorators.js';

/**
 * The subdomain decides the firm (decision A, 26 Dec 2026). On every firm request this looks up
 * the user's membership in that firm; only an ACTIVE one passes. Role comes from the database, so
 * deactivation and role changes apply immediately. The session must also be signed in to the
 * firm (session_firms). Only after this does `context.firm` exist,
 * which is what the firm-scoped Prisma client filters by.
 */
@Injectable()
export class MembershipGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(NO_FIRM, targets)) return true;

    const ctx = RequestContextStore.get();
    const slug = ctx?.subdomainSlug;
    if (!ctx?.user || !slug) throw Errors.noFirmAccess();

    // Unscoped on purpose: this is the lookup that establishes the firm scope.
    const membership = await this.prisma.unscoped.membership.findFirst({
      where: { userId: ctx.user.id, status: 'ACTIVE', firm: { slug } },
      select: {
        id: true,
        role: true,
        firm: {
          select: {
            id: true,
            slug: true,
            name: true,
            subscriptionStatus: true,
            plan: true,
            trialEndsAt: true,
            requireTwoStep: true,
            closedAt: true,
            purgedAt: true,
            subscription: {
              select: {
                currentPeriodEnd: true,
                graceUntil: true,
                pendingPlan: true,
                pendingInterval: true,
              },
            },
          },
        },
      },
    });
    // Same answer whether the firm doesn't exist or the user isn't in it.
    if (!membership || membership.firm.purgedAt) throw Errors.noFirmAccess();

    // Being a member isn't enough: this session must have signed in to the firm (decision
    // 28 Dec 2026, Slack style). Only members get this answer, so it reveals nothing to others.
    const signedIn = ctx.sessionId
      ? await this.prisma.unscoped.sessionFirm.findUnique({
          where: { familyId_firmId: { familyId: ctx.sessionId, firmId: membership.firm.id } },
          select: { id: true },
        })
      : null;
    if (!signedIn) {
      throw new AppError(
        'FIRM_SIGN_IN_REQUIRED',
        403,
        `Sign in to ${membership.firm.name} to continue.`,
      );
    }

    // A closed firm: only the closed screen and reopening, until its records are deleted.
    if (
      membership.firm.closedAt &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_CLOSED_FIRM, targets)
    ) {
      throw new AppError('FIRM_CLOSED', 403, `${membership.firm.name} has been closed.`);
    }

    // The firm requires two-step login and this account hasn't set it up: nothing in the firm
    // until it has. Setting it up uses account routes (/me/two-step), which skip this guard.
    if (membership.firm.requireTwoStep && !ctx.user.twoStepEnabled) {
      throw new AppError(
        'TWO_STEP_REQUIRED',
        403,
        `${membership.firm.name} requires two-step login. Set it up to continue.`,
      );
    }

    ctx.membership = { id: membership.id, role: membership.role };
    const {
      subscription: sub,
      trialEndsAt,
      requireTwoStep: _r,
      name: _n,
      closedAt: _c,
      purgedAt: _p,
      ...firm
    } = membership.firm;
    ctx.firm = {
      ...firm,
      billing: {
        trialEndsAt,
        currentPeriodEnd: sub?.currentPeriodEnd ?? null,
        graceUntil: sub?.graceUntil ?? null,
        pendingDue: !!(sub?.pendingPlan || sub?.pendingInterval),
      },
    };
    return true;
  }
}
