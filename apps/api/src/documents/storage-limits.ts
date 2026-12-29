import {
  daysBetween,
  lagosDateKey,
  type Plan,
  planAfterTrial,
  PLANS,
  storageLimit,
  type SubscriptionStatus,
  TRIAL_STORAGE_NOTICE_DAYS,
} from '@gaskiya/shared';
import type { ScopedTx } from '../prisma/prisma.factory.js';

/** Admins are emailed when storage use first reaches each of these (percent of the plan limit). */
export const STORAGE_WARN_LEVELS = [80, 95] as const;

/** The highest warning level `used` has reached (0, 80 or 95). */
export function warnLevel(used: number, limit: number | null): number {
  if (limit === null || limit <= 0) return 0;
  const pct = (used / limit) * 100;
  return STORAGE_WARN_LEVELS.findLast((l) => pct >= l) ?? 0;
}

/** Every stored file, Trash included (decision 3). Call inside the firm lock when it matters. */
export async function usedBytes(tx: ScopedTx): Promise<number> {
  const sum = await tx.document.aggregate({ _sum: { sizeBytes: true } });
  return Number(sum._sum.sizeBytes ?? 0n);
}

/**
 * After space is freed (Delete forever, Empty Trash, the 30-day purge, a blocked file): lowers
 * the stored warning level to where use is now, so the next rise past 80% or 95% emails again.
 * Never raises it (only an upload does, with its email). Runs in the firm's scope.
 */
export async function rearmStorageWarning(tx: ScopedTx): Promise<void> {
  const firm = await tx.firm.findFirst({
    select: { plan: true, subscriptionStatus: true, storageWarnLevel: true },
  });
  if (!firm?.storageWarnLevel) return;
  const level = warnLevel(await usedBytes(tx), storageLimit(firm.plan, firm.subscriptionStatus));
  if (level < firm.storageWarnLevel)
    await tx.firm.updateMany({ data: { storageWarnLevel: level } });
}

/**
 * A trial in its last 7 days whose firm stores more than the plan after the trial allows (the one
 * paid for, else the cheapest): that plan, the use and its limit. Null otherwise.
 */
export function trialStorageShortfall(
  f: { plan: Plan | null; subscriptionStatus: SubscriptionStatus; trialEndsAt: Date },
  used: number,
  now = new Date(),
) {
  if (f.subscriptionStatus !== 'TRIAL') return null;
  // Lagos calendar days, as the trial notices count them.
  const days = daysBetween(lagosDateKey(now), lagosDateKey(f.trialEndsAt));
  if (f.trialEndsAt <= now || days > Math.max(...TRIAL_STORAGE_NOTICE_DAYS)) return null;
  const plan = planAfterTrial(f.plan);
  const limit = plan ? PLANS[plan].storageBytes : null;
  if (!plan || limit === null || used <= limit) return null;
  return { plan, usedBytes: used, limitBytes: limit };
}
