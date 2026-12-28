import { jwtVerify, SignJWT } from 'jose';
import { env } from '../config/env.js';

/**
 * Operator tokens (decided 28 Dec 2026). Signed with OPS_JWT_SECRET, never the firm secrets, and
 * carry their own issuer, audience and `typ`, so a firm token fails here and an operator token
 * fails on firm routes (different key and audience).
 */
export const OPS_ACCESS_TTL_SECONDS = 15 * 60;
/** An operator session lasts at most 12 hours from sign-in; refreshing doesn't extend it. */
export const OPS_SESSION_TTL_SECONDS = 12 * 3600;
export const OPS_TICKET_TTL_SECONDS = 5 * 60;
const ISSUER = 'gaskiya-ops';
const AUDIENCE = 'gaskiya-ops';

const key = () => new TextEncoder().encode(env().OPS_JWT_SECRET!);

export interface OpsAccessClaims {
  sub: string; // operator id
  sid: string; // refresh family
}

export function signOpsAccess(c: OpsAccessClaims): Promise<string> {
  return new SignJWT({ sid: c.sid, typ: 'ops-access' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(c.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${OPS_ACCESS_TTL_SECONDS}s`)
    .sign(key());
}

export async function verifyOpsAccess(token: string): Promise<OpsAccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    });
    if (payload.typ !== 'ops-access' || !payload.sub || typeof payload.sid !== 'string')
      return null;
    return { sub: payload.sub, sid: payload.sid };
  } catch {
    return null;
  }
}

/** Proof of the password step, for the two-step screen. Not a session. */
export function signOpsTicket(operatorId: string): Promise<string> {
  return new SignJWT({ typ: 'ops-ticket' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(operatorId)
    .setIssuer(ISSUER)
    .setAudience(`${AUDIENCE}:ticket`)
    .setIssuedAt()
    .setExpirationTime(`${OPS_TICKET_TTL_SECONDS}s`)
    .sign(key());
}

export async function verifyOpsTicket(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, key(), {
      issuer: ISSUER,
      audience: `${AUDIENCE}:ticket`,
      algorithms: ['HS256'],
    });
    return payload.typ === 'ops-ticket' && payload.sub ? payload.sub : null;
  } catch {
    return null;
  }
}
