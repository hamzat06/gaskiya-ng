import { Logger } from '@nestjs/common';
import { env } from '../config/env.js';
import {
  ALL_PLAN_KEYS,
  type PackKey,
  packEnvName,
  type PlanKey,
  planEnvName,
  planKeyLabel,
} from './plan-codes.js';

/** The code set in PAYSTACK_PLAN_* for this plan, if any. */
export function planCodeOverride(k: PlanKey): string | undefined {
  return (env() as Record<string, unknown>)[planEnvName(k)] as string | undefined;
}

/** The code set in PAYSTACK_PACK_* for this storage pack, if any. */
export function packCodeOverride(k: PackKey): string | undefined {
  return (env() as Record<string, unknown>)[packEnvName(k)] as string | undefined;
}

/**
 * At startup: which plans use a code from the environment and which are found by name in Paystack.
 * Plan names only; the codes themselves aren't logged.
 */
export function logPlanCodeSources(logger = new Logger('PlanCodes')) {
  const fromEnv = ALL_PLAN_KEYS.filter((k) => planCodeOverride(k));
  const byName = ALL_PLAN_KEYS.filter((k) => !planCodeOverride(k));
  logger.log(
    `Paystack plan codes: ${fromEnv.length} from environment${
      fromEnv.length ? ` (${fromEnv.map(planKeyLabel).join(', ')})` : ''
    }, ${byName.length} found or created by name.`,
  );
}
