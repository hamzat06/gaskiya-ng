import { jwtVerify, SignJWT } from 'jose';
import type { Role } from '@gaskiya/shared';
import { env } from '../../config/env.js';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_SECONDS = 7 * 24 * 3600;
const ISSUER = 'gaskiya-api';
const AUDIENCE = 'gaskiya';

/** Access token claims (SPEC "Sessions") plus `sid`, the refresh family, for instant revocation. */
export interface AccessClaims {
  sub: string;
  active_firm_id: string | null;
  membership_id: string | null;
  role: Role | null;
  sid: string;
}

const key = (secret: string) => new TextEncoder().encode(secret);

export async function signAccessToken(claims: AccessClaims): Promise<string> {
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_SECONDS}s`)
    .sign(key(env().JWT_ACCESS_SECRET));
}

export async function verifyAccessToken(token: string): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(env().JWT_ACCESS_SECRET), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    });
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;
    return payload as unknown as AccessClaims;
  } catch {
    return null;
  }
}

export interface RefreshClaims {
  sub: string;
  sid: string;
  jti: string;
}

export async function signRefreshToken(claims: RefreshClaims): Promise<string> {
  return new SignJWT({ sid: claims.sid })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.sub)
    .setJti(claims.jti)
    .setIssuer(ISSUER)
    .setAudience(`${AUDIENCE}:refresh`)
    .setIssuedAt()
    .setExpirationTime(`${REFRESH_TTL_SECONDS}s`)
    .sign(key(env().JWT_REFRESH_SECRET));
}

export async function verifyRefreshToken(token: string): Promise<RefreshClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(env().JWT_REFRESH_SECRET), {
      issuer: ISSUER,
      audience: `${AUDIENCE}:refresh`,
      algorithms: ['HS256'],
    });
    if (!payload.sub || typeof payload.sid !== 'string' || !payload.jti) return null;
    return { sub: payload.sub, sid: payload.sid, jti: payload.jti };
  } catch {
    return null;
  }
}
