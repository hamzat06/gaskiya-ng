import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lowestPlanWith, PLAN_LABEL, type PlanFeature, planHas } from '@gaskiya/shared';
import { RequestContextStore } from '../context/request-context.js';
import { AppError } from '../http/app-error.js';
import { REQUIRES_FEATURE } from './decorators.js';

const WHAT: Record<PlanFeature, string> = {
  TEAM: 'Working as a team (inviting people, roles, assigning cases)',
  ANALYTICS: 'Analytics',
  CLIENT_LINKS: 'Client update links',
};

/** "Working as a team … needs the Chambers plan or higher." The plan comes from PLANS. */
export function planRequired(feature: PlanFeature) {
  return new AppError(
    'PLAN_REQUIRED',
    403,
    `${WHAT[feature]} needs the ${PLAN_LABEL[lowestPlanWith(feature)]} plan or higher. An Admin can change plan in Settings → Billing.`,
  );
}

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
    if (planHas(firm.plan, feature)) return true;
    throw planRequired(feature);
  }
}
