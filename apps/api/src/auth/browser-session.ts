import type { Request, Response } from 'express';
import { setSlotSession, signedInSlots, slotForNewSession } from '../common/auth/account-slots.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { IssuedTokens, SessionsService } from './sessions.service.js';

/**
 * Puts a new session in the browser, in the account slot it belongs to (account-slots.ts). If
 * that slot already held a session (log in again, sign up for a second firm, accept an invite),
 * that one is ended: its cookie is about to be overwritten and it would otherwise linger in the
 * sessions list until it expired. The same person keeps that session's signed-in firms. Returns the slot, so the web app can name it on the next page.
 */
export async function startBrowserSession(
  sessions: SessionsService,
  prisma: PrismaService,
  req: Request,
  res: Response,
  tokens: IssuedTokens,
): Promise<number> {
  let place: Awaited<ReturnType<typeof slotForNewSession>>;
  try {
    place = await slotForNewSession(req, prisma, tokens.userId);
  } catch (e) {
    // No room for another account: the session just made must not linger.
    await sessions.revokeFamily(tokens.sessionId, 'ended');
    throw e;
  }
  if (place.replaces && place.replaces !== tokens.sessionId) {
    // The same person signing in again here keeps the firms that session was signed in to.
    const old = (await signedInSlots(req)).find((s) => s.sessionId === place.replaces);
    if (old?.userId === tokens.userId)
      await sessions.carryFirms(place.replaces, tokens.sessionId, tokens.userId);
    await sessions.revokeFamily(place.replaces, 'logout');
  }
  setSlotSession(res, place.slot, tokens.access, tokens.refresh);
  return place.slot;
}
