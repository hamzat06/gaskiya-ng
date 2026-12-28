import { personLabel } from '@gaskiya/shared';
import type { ScopedPrismaClient, ScopedTx } from '../prisma/prisma.factory.js';

/** Turns a stored author name into "Name (former member)" / "Name (account closed)" if they've gone. */
export type AuthorLabel = <T extends string | null>(userId: string | null, name: T) => T;

export const asStored: AuthorLabel = (_userId, name) => name;

/**
 * Looks up, in one query, whether each author still has an active membership in this firm and
 * an open account (SPEC "Removing someone": their name stays on their work, labelled). Uses the
 * firm-scoped client, so only this firm's memberships are read.
 */
export async function authorLabels(
  db: ScopedPrismaClient | ScopedTx,
  userIds: (string | null | undefined)[],
): Promise<AuthorLabel> {
  const ids = [...new Set(userIds.filter((id): id is string => !!id))];
  if (!ids.length) return asStored;
  const rows = await db.membership.findMany({
    where: { userId: { in: ids } },
    select: { userId: true, status: true, user: { select: { status: true } } },
  });
  const byUser = new Map(rows.map((r) => [r.userId, r]));
  return ((userId: string | null, name: string | null) => {
    if (!userId || name === null) return name;
    const m = byUser.get(userId);
    return personLabel(name, {
      accountClosed: m?.user.status === 'CLOSED',
      formerMember: !m || m.status === 'DEACTIVATED',
    });
  }) as AuthorLabel;
}
