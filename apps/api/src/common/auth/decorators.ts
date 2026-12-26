import { SetMetadata } from '@nestjs/common';
import type { Role } from '@gaskiya/shared';
import { Throttle } from '@nestjs/throttler';

export const IS_PUBLIC = 'gaskiya:public';
export const ALLOW_UNVERIFIED = 'gaskiya:allow-unverified';
export const NO_FIRM = 'gaskiya:no-firm';

/** No login needed. Skips every guard after the rate limit. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Logged in but email not yet confirmed is fine (verify, resend-code, logout). */
export const AllowUnverified = () => SetMetadata(ALLOW_UNVERIFIED, true);

/** Account-level route: needs a login but no firm subdomain (e.g. /me, switch firm). */
export const NoFirm = () => SetMetadata(NO_FIRM, true);

/** Auth endpoints: 10 requests a minute per IP (SPEC "Rate limits"). Default is 60. */
export const AuthRateLimit = () => Throttle({ default: { limit: 10, ttl: 60_000 } });

export const ROLES = 'gaskiya:roles';

/** Only these roles in the subdomain's firm (SPEC "Roles and access"). Checked by RolesGuard. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);
