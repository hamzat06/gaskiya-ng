import type { PlanFeature } from '@gaskiya/shared';
import { applyDecorators, SetMetadata } from '@nestjs/common';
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

export const AUTH_LIMITED = 'gaskiya:auth-limited';

/**
 * Auth endpoints: 10 requests a minute per IP (SPEC "Rate limits"). Always counted per address,
 * even with a session cookie, so throwaway accounts can't multiply someone's guesses.
 */
export const AuthRateLimit = () =>
  applyDecorators(
    SetMetadata(AUTH_LIMITED, true),
    Throttle({ default: { limit: 10, ttl: 60_000 } }),
  );

export const ROLES = 'gaskiya:roles';

/** Only these roles in the subdomain's firm (SPEC "Roles and access"). Checked by RolesGuard. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const ALLOW_WHEN_EXPIRED = 'gaskiya:allow-when-expired';

/**
 * Still writable when the firm's subscription has ended (SPEC: EXPIRED is read-only). Only for
 * what's needed to pay or leave: billing.
 */
export const AllowWhenExpired = () => SetMetadata(ALLOW_WHEN_EXPIRED, true);

export const REQUIRES_FEATURE = 'gaskiya:requires-feature';
/** Only firms whose plan includes this feature (PLANS in @gaskiya/shared; the trial has all). */
export const RequiresFeature = (feature: PlanFeature) => SetMetadata(REQUIRES_FEATURE, feature);

export const ALLOW_CLOSED_FIRM = 'gaskiya:allow-closed-firm';

/**
 * Still reachable while the firm is closed: what the closed screen needs (the current firm) and
 * reopening it. Everything else in a closed firm is refused with FIRM_CLOSED.
 */
export const AllowClosedFirm = () => SetMetadata(ALLOW_CLOSED_FIRM, true);
