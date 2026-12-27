import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { planHasTeam } from '@gaskiya/shared';
import { RequestContextStore } from '../context/request-context.js';
import { AppError } from '../http/app-error.js';
import { type PlanFeature, REQUIRES_FEATURE } from './decorators.js';

const MESSAGE: Record<PlanFeature, string> = {
  TEAM: 'Inviting your team needs the Firm plan or higher. An Admin can change plan in Settings → Billing.',
};

/** Plan-only features, enforced in the API (SPEC "Plan limits … not only by hiding buttons"). */
@Injectable()
export class PlanGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const feature = this.reflector.getAllAndOverride<PlanFeature | undefined>(REQUIRES_FEATURE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!feature) return true;
    const firm = RequestContextStore.get()?.firm;
    if (!firm) return true;
    if (feature === 'TEAM' && planHasTeam(firm.plan)) return true;
    throw new AppError('PLAN_REQUIRED', 403, MESSAGE[feature]);
  }
}
