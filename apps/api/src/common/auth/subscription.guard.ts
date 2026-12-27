import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { BillingService } from '../../billing/billing.service.js';
import { effectiveStatus } from '../../billing/billing-state.js';
import { RequestContextStore } from '../context/request-context.js';
import { AppError } from '../http/app-error.js';
import { ALLOW_WHEN_EXPIRED } from './decorators.js';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * SPEC: an EXPIRED firm is read-only. Runs after the membership guard, on firm routes only.
 * Checks the dates on every request too (not only the daily job), so a trial ends on time.
 */
@Injectable()
export class SubscriptionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly billing: BillingService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const ctx = RequestContextStore.get();
    const firm = ctx?.firm;
    if (!firm) return true; // public or account-level route
    const now = new Date();
    const dates = firm.billing;
    if (dates) {
      const due = effectiveStatus({ subscriptionStatus: firm.subscriptionStatus, ...dates }, now);
      if (
        due.status !== firm.subscriptionStatus ||
        (dates.pendingDue && dates.currentPeriodEnd! <= now)
      ) {
        firm.subscriptionStatus = await this.billing.refresh({}, now);
      }
    }
    if (firm.subscriptionStatus !== 'EXPIRED') return true;
    const req = context.switchToHttp().getRequest<Request>();
    if (READS.has(req.method)) return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(ALLOW_WHEN_EXPIRED, targets)) return true;
    throw new AppError(
      'SUBSCRIPTION_EXPIRED',
      402,
      ctx.membership?.role === 'ADMIN'
        ? "Your firm's subscription has ended, so Gaskiya is read-only. Choose a plan in Settings → Billing to carry on."
        : "Your firm's subscription has ended, so Gaskiya is read-only. Ask an Admin to choose a plan.",
    );
  }
}
