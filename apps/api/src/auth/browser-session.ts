import type { Request, Response } from 'express';
import { readCookie, REFRESH_COOKIE, setSessionCookies } from '../common/auth/cookies.js';
import type { IssuedTokens, SessionsService } from './sessions.service.js';

/**
 * Puts a new session in the browser. If the browser already had one (log in again, sign up for a
 * second firm, accept an invite), that one is ended: its cookie is about to be overwritten and it
 * would otherwise linger in the sessions list until it expired.
 */
export async function startBrowserSession(
  sessions: SessionsService,
  req: Request,
  res: Response,
  tokens: IssuedTokens,
): Promise<void> {
  const previous = await sessions.familyOf(readCookie(req, REFRESH_COOKIE));
  if (previous && previous !== tokens.sessionId) await sessions.revokeFamily(previous, 'logout');
  setSessionCookies(res, tokens.access, tokens.refresh);
}
