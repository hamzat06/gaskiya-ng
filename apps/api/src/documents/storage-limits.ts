import {
  daysBetween,
  lagosDateKey,
  type Plan,
  planAfterTrial,
  PLANS,
  STORAGE_PACKS,
  type StoragePackSize,
  storageLimit,
  type SubscriptionStatus,
  TRIAL_STORAGE_NOTICE_DAYS,
} from '@gaskiya/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ScopedTx } from '../prisma/prisma.factory.js';

/**
 * An ACTIVE pack's renewal is charged on its paid-until date and the webhook comes minutes later;
 * it keeps counting for this long after that date, until the daily pack check renews it or marks
 * it past due (SPEC "Storage packs").
 */
export const PACK_RENEWAL_SLACK_MS = 2 * 86_400_000;

/**
 * Storage packs that count at `at`: ACTIVE (paid up, with the renewal slack), NON_RENEWING until
 * paid-until, PAST_DUE until its grace ends. A pack paid past the plan's end keeps counting until
 * its own date; the firm still follows the plan's read-only rules.
 */
export function countingPacks(at = new Date()): Prisma.StoragePackWhereInput {
  return {
    OR: [
      { status: 'ACTIVE', paidUntil: { gt: new Date(at.getTime() - PACK_RENEWAL_SLACK_MS) } },
      { status: 'NON_RENEWING', paidUntil: { gt: at } },
      { status: 'PAST_DUE', graceUntil: { gt: at } },
    ],
  };
}

/**
 * Packs that will still count at a later date `at` (a scheduled plan change): renewing (ACTIVE)
 * packs that count now, and stopped or past-due ones still paid for then.
 */
export function packsStillCounting(at: Date, now = new Date()): Prisma.StoragePackWhereInput {
  return {
    OR: [
      { status: 'ACTIVE', paidUntil: { gt: new Date(now.getTime() - PACK_RENEWAL_SLACK_MS) } },
      { status: 'NON_RENEWING', paidUntil: { gt: at } },
      { status: 'PAST_DUE', graceUntil: { gt: at } },
    ],
  };
}

/** Bytes of one firm's packs matching `where` (countingPacks or packsStillCounting). */
export async function packBytesWhere(
  db: PackReader,
  firmId: string,
  where: Prisma.StoragePackWhereInput,
): Promise<number> {
  const rows = await db.storagePack.findMany({
    where: { firmId, ...where },
    select: { firmId: true, size: true },
  });
  return rows.reduce((n, r) => n + STORAGE_PACKS[r.size].bytes, 0);
}

/** countingPacks for one pack already loaded. */
export function packCounts(
  p: { status: string; paidUntil: Date | null; graceUntil: Date | null },
  at = new Date(),
): boolean {
  const t = at.getTime();
  if (p.status === 'ACTIVE')
    return !!p.paidUntil && p.paidUntil.getTime() > t - PACK_RENEWAL_SLACK_MS;
  if (p.status === 'NON_RENEWING') return !!p.paidUntil && p.paidUntil.getTime() > t;
  if (p.status === 'PAST_DUE') return !!p.graceUntil && p.graceUntil.getTime() > t;
  return false;
}

/** Any Prisma client that can read packs: the firm-scoped one, a transaction, or unscoped (jobs). */
export interface PackReader {
  storagePack: {
    findMany(args: {
      where: Prisma.StoragePackWhereInput;
      select: { firmId: true; size: true };
    }): Promise<{ firmId: string; size: StoragePackSize }[]>;
  };
}

/** Bytes of storage packs counting at `at`, per firm. */
export async function packBytesByFirm(
  db: PackReader,
  firmIds: string[],
  at = new Date(),
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!firmIds.length) return out;
  const rows = await db.storagePack.findMany({
    where: { firmId: { in: firmIds }, ...countingPacks(at) },
    select: { firmId: true, size: true },
  });
  for (const r of rows) out.set(r.firmId, (out.get(r.firmId) ?? 0) + STORAGE_PACKS[r.size].bytes);
  return out;
}

/** The firm's storage limit: its plan's (or the trial's) plus packs counting now. null = unlimited. */
export function limitWithPacks(
  plan: Plan | null,
  subscriptionStatus: SubscriptionStatus | string,
  packBytes: number,
): number | null {
  const base = storageLimit(plan, subscriptionStatus);
  return base === null ? null : base + packBytes;
}

/** limitWithPacks for one firm, reading its packs. */
export async function firmStorageLimit(
  db: PackReader,
  firm: { id: string; plan: Plan | null; subscriptionStatus: SubscriptionStatus | string },
  at = new Date(),
): Promise<number | null> {
  const packs = (await packBytesByFirm(db, [firm.id], at)).get(firm.id) ?? 0;
  return limitWithPacks(firm.plan, firm.subscriptionStatus, packs);
}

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
    select: { id: true, plan: true, subscriptionStatus: true, storageWarnLevel: true },
  });
  if (!firm?.storageWarnLevel) return;
  const level = warnLevel(await usedBytes(tx), await firmStorageLimit(tx, firm));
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
