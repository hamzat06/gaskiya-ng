import type { PrismaClient } from '../../generated/prisma/client.js';
import { encryptSecret, readSecret, UnreadableSecretError } from './totp.js';

export interface RekeyResult {
  /** Locked again with the current key. */
  moved: number;
  /** Already on the current key. */
  current: number;
  /** Locked with a key that isn't configured: those people must set two-step login up again. */
  unreadable: number;
}

/**
 * Locks every stored authenticator key with the current TOTP_ENCRYPTION_KEY (README "Changing the
 * two-step key"). Safe to run more than once and while people log in: each row is only replaced
 * if it still holds the value that was read.
 */
export async function rekeyAuthenticatorKeys(prisma: PrismaClient): Promise<RekeyResult> {
  const result: RekeyResult = { moved: 0, current: 0, unreadable: 0 };
  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.user.findMany({
      where: { totpSecret: { not: null } },
      select: { id: true, totpSecret: true },
      orderBy: { id: 'asc' },
      take: 200,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!rows.length) return result;
    for (const row of rows) {
      const stored = row.totpSecret!;
      let read: ReturnType<typeof readSecret>;
      try {
        read = readSecret(stored);
      } catch (e) {
        if (!(e instanceof UnreadableSecretError)) throw e;
        result.unreadable++;
        continue;
      }
      if (!read.stale) {
        result.current++;
        continue;
      }
      const { count } = await prisma.user.updateMany({
        where: { id: row.id, totpSecret: stored },
        data: { totpSecret: encryptSecret(read.secret) },
      });
      // 0: it changed meanwhile (a login already moved it, or it was reset): nothing to do.
      if (count) result.moved++;
      else result.current++;
    }
    cursor = rows[rows.length - 1]!.id;
  }
}
