import { MAX_FOUNDING_FIRMS } from '@gaskiya/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { auditUnscoped } from '../audit/audit.js';

/** Who marks founding firms: Gaskiya itself, from the command line. */
export const GASKIYA = { id: null, name: 'Gaskiya' };

export class FoundingError extends Error {}

export interface FoundingResult {
  firmId: string;
  firmName: string;
  /** false when the firm was already in that state. */
  changed: boolean;
}

/**
 * Marks a firm as a founding firm (SPEC "Founding firms"): 50% off every self-serve plan for 12
 * months from its first period paid at the founding price, then 25% off while it stays subscribed. At most MAX_FOUNDING_FIRMS at once. Unscoped on purpose: an
 * operator command, not a firm request.
 */
/** Runs inside the same transaction once the flag changed (the console's own audit entry). */
export type FoundingAfter = (tx: Prisma.TransactionClient, firmId: string) => Promise<void>;

export async function markFounding(
  prisma: PrismaClient,
  slug: string,
  after?: FoundingAfter,
): Promise<FoundingResult> {
  return prisma.$transaction(async (tx) => {
    // One marking at a time, so two runs can't both take the 10th place.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('gaskiya:founding-firms'))`;
    const firm = await findFirm(tx, slug);
    if (firm.isFoundingMember) return { firmId: firm.id, firmName: firm.name, changed: false };
    const marked = await tx.firm.count({ where: { isFoundingMember: true } });
    if (marked >= MAX_FOUNDING_FIRMS) {
      throw new FoundingError(
        `There are already ${MAX_FOUNDING_FIRMS} founding firms. Unmark one before adding another.`,
      );
    }
    await tx.firm.update({
      where: { id: firm.id },
      data: { isFoundingMember: true, foundingMarkedAt: new Date() },
    });
    await auditUnscoped(tx, firm.id, GASKIYA, { action: 'firm.founding_marked', entity: 'firm' });
    await after?.(tx, firm.id);
    return { firmId: firm.id, firmName: firm.name, changed: true };
  });
}

export async function unmarkFounding(
  prisma: PrismaClient,
  slug: string,
  after?: FoundingAfter,
): Promise<FoundingResult> {
  return prisma.$transaction(async (tx) => {
    const firm = await findFirm(tx, slug);
    if (!firm.isFoundingMember) return { firmId: firm.id, firmName: firm.name, changed: false };
    await tx.firm.update({
      where: { id: firm.id },
      // A firm marked again later starts a new 12 months at 50% from its next payment.
      data: {
        isFoundingMember: false,
        foundingMarkedAt: null,
        foundingDiscountStartedAt: null,
        foundingStepDownAt: null,
      },
    });
    await auditUnscoped(tx, firm.id, GASKIYA, { action: 'firm.founding_unmarked', entity: 'firm' });
    await after?.(tx, firm.id);
    return { firmId: firm.id, firmName: firm.name, changed: true };
  });
}

async function findFirm(tx: Pick<PrismaClient, 'firm'>, slug: string) {
  const firm = await tx.firm.findUnique({
    where: { slug },
    select: { id: true, name: true, isFoundingMember: true, purgedAt: true },
  });
  if (!firm || firm.purgedAt) throw new FoundingError(`No firm at ${slug}.`);
  return firm;
}
