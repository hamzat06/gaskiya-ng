import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';

/** The same shapes the sign-in code uses to remove session_firms rows. */
export type SignInWhere = Pick<Prisma.PushSubscriptionWhereInput, 'userId' | 'familyId' | 'firmId'>;

/**
 * Push devices stop when the sign-in they were turned on under ends (decided 28 Dec 2026):
 * "Log out of this firm", "Log out of everything", a session ending or being revoked, other
 * sessions signed out after a password, email or two-step change, and removal from the firm.
 * Called next to every session_firms delete, with the same filter. Unscoped: auth plumbing.
 * Sending also checks the session is still signed in to the firm, so a missed call still stops.
 */
export function revokePush(db: PrismaClient, where: SignInWhere) {
  return db.pushSubscription.updateMany({
    where: { ...where, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
