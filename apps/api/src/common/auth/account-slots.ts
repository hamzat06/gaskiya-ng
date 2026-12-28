import {
  ACCOUNT_HEADER,
  ADD_ACCOUNT_HEADER,
  FIRM_ACCOUNT_HEADER,
  MAX_ACCOUNTS,
} from '@gaskiya/shared';
import type { Request, Response } from 'express';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { RequestContextStore } from '../context/request-context.js';
import { AppError } from '../http/app-error.js';
import { verifyRefreshToken } from './access-token.js';
import {
  ACCESS_COOKIE,
  clearCookie,
  readCookie,
  REFRESH_COOKIE,
  setAccessCookieNamed,
  setSessionCookiesNamed,
} from './cookies.js';

/**
 * Several accounts in one browser (Slack style). Account 0 keeps the original cookie names
 * (gsk_access, gsk_refresh); accounts 1–4 add a suffix (gsk_access_1 …). Each account is its own
 * session with its own refresh rotation and reuse detection.
 *
 * Which account a request acts as:
 * 1. the `x-gsk-account` header, when the web app names one (pages on the main site);
 * 2. on a firm's address, an account whose session is signed in to that firm (when several
 *    are, the one named by `x-gsk-as`, else the lowest-numbered); failing that, an account that
 *    is a member, which then sees the firm's sign-in screen;
 * 3. otherwise account 0, or the lowest signed-in account.
 */
export const accessCookie = (slot: number) => (slot ? `${ACCESS_COOKIE}_${slot}` : ACCESS_COOKIE);
export const refreshCookie = (slot: number) =>
  slot ? `${REFRESH_COOKIE}_${slot}` : REFRESH_COOKIE;

const SLOTS = Array.from({ length: MAX_ACCOUNTS }, (_, i) => i);

/** The account named by the header, if valid. */
export function headerSlot(req: Request): number | null {
  const raw = req.header(ACCOUNT_HEADER);
  if (!raw || !/^\d$/.test(raw)) return null;
  const n = Number(raw);
  return n < MAX_ACCOUNTS ? n : null;
}

export const wantsNewAccount = (req: Request) => req.header(ADD_ACCOUNT_HEADER) === '1';

export interface SignedInSlot {
  slot: number;
  userId: string;
  sessionId: string;
}

const SLOTS_KEY = Symbol('gaskiya.signedInSlots');
const SLOT_KEY = Symbol('gaskiya.accountSlot');
type Tagged = Request & {
  [SLOTS_KEY]?: Promise<SignedInSlot[]>;
  [SLOT_KEY]?: Promise<number>;
};

/**
 * Accounts with a refresh cookie whose signature checks out. Only the signature: whether the
 * session is still live is checked by whoever uses it. Cached per request.
 */
export function signedInSlots(req: Request): Promise<SignedInSlot[]> {
  const r = req as Tagged;
  r[SLOTS_KEY] ??= (async () => {
    const out: SignedInSlot[] = [];
    for (const slot of SLOTS) {
      const token = readCookie(req, refreshCookie(slot));
      const claims = token ? await verifyRefreshToken(token) : null;
      if (claims) out.push({ slot, userId: claims.sub, sessionId: claims.sid });
    }
    return out;
  })();
  return r[SLOTS_KEY];
}

/** The account this request acts as (see the module comment). Cached per request. */
export function requestSlot(req: Request, prisma: PrismaService): Promise<number> {
  const r = req as Tagged;
  r[SLOT_KEY] ??= (async () => {
    const named = headerSlot(req);
    if (named !== null) return named;
    const slots = await signedInSlots(req);
    if (slots.length <= 1) return slots[0]?.slot ?? 0;
    const slug = RequestContextStore.get()?.subdomainSlug;
    if (slug) {
      // Unscoped on purpose: which of this browser's own accounts belongs to the firm.
      const members = await prisma.unscoped.membership.findMany({
        where: { userId: { in: slots.map((s) => s.userId) }, status: 'ACTIVE', firm: { slug } },
        select: { userId: true },
      });
      const ids = new Set(members.map((m) => m.userId));
      // Accounts whose session is signed in to this firm come first; a member that isn't gets
      // the firm's sign-in screen.
      const signed = await prisma.unscoped.sessionFirm.findMany({
        where: { familyId: { in: slots.map((s) => s.sessionId) }, firm: { slug } },
        select: { familyId: true, userId: true },
      });
      const ready = slots.filter((s) =>
        signed.some(
          (r) => r.familyId === s.sessionId && r.userId === s.userId && ids.has(s.userId),
        ),
      );
      const chosen = req.header(FIRM_ACCOUNT_HEADER);
      const pick = (list: SignedInSlot[]) =>
        (chosen && list.find((s) => s.userId === chosen)) || list[0];
      const match = pick(ready) ?? pick(slots.filter((s) => ids.has(s.userId)));
      if (match) return match.slot;
    }
    return slots.find((s) => s.slot === 0)?.slot ?? slots[0]!.slot;
  })();
  return r[SLOT_KEY];
}

/**
 * Where a new session goes. The same person already signed in: their slot (the old session there
 * ends). Adding an account: the first free slot. Otherwise the request's account is replaced, as
 * a plain login always did, so a login on a shared computer never silently keeps someone else's
 * other accounts within reach.
 */
export async function slotForNewSession(
  req: Request,
  prisma: PrismaService,
  userId: string,
): Promise<{ slot: number; replaces: string | null }> {
  const slots = await signedInSlots(req);
  const mine = slots.find((s) => s.userId === userId);
  if (mine) return { slot: mine.slot, replaces: mine.sessionId };
  if (wantsNewAccount(req)) {
    const free = SLOTS.find((n) => !slots.some((s) => s.slot === n));
    if (free === undefined) throw tooManyAccounts();
    return { slot: free, replaces: null };
  }
  const slot = await requestSlot(req, prisma);
  return { slot, replaces: slots.find((s) => s.slot === slot)?.sessionId ?? null };
}

export const tooManyAccounts = () =>
  new AppError(
    'TOO_MANY_ACCOUNTS',
    409,
    `You can be signed in to ${MAX_ACCOUNTS} accounts at once. Sign out of one first.`,
  );

export function setSlotSession(res: Response, slot: number, access: string, refresh: string) {
  setSessionCookiesNamed(res, accessCookie(slot), refreshCookie(slot), access, refresh);
}

export function setSlotAccess(res: Response, slot: number, access: string) {
  setAccessCookieNamed(res, accessCookie(slot), access);
}

export function clearSlot(res: Response, slot: number) {
  clearCookie(res, accessCookie(slot));
  clearCookie(res, refreshCookie(slot));
}

/** Every account cookie this browser sent. */
export function clearAllSlots(res: Response, req: Request) {
  for (const slot of SLOTS) {
    if (readCookie(req, accessCookie(slot)) || readCookie(req, refreshCookie(slot)))
      clearSlot(res, slot);
  }
}
