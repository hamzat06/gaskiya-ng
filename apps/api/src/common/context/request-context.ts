import { AsyncLocalStorage } from 'node:async_hooks';
import type { Plan, Role, SubscriptionStatus } from '@gaskiya/shared';

export interface ContextUser {
  id: string;
  fullName: string;
  emailVerified: boolean;
  /** Two-step login is on for the account (firms can require it). */
  twoStepEnabled: boolean;
}

export interface ContextMembership {
  id: string;
  role: Role;
}

export interface ContextFirm {
  id: string;
  slug: string;
  subscriptionStatus: SubscriptionStatus;
  plan: Plan | null;
  /** Dates the subscription guard checks against (set by the membership guard). */
  billing?: {
    trialEndsAt: Date;
    currentPeriodEnd: Date | null;
    graceUntil: Date | null;
    /** A scheduled plan change waits for currentPeriodEnd. */
    pendingDue: boolean;
  };
}

/**
 * Per-request state, carried with AsyncLocalStorage so services and the Prisma firm-scope
 * extension can read it without passing it through every call.
 *
 * - The middleware creates it with requestId, ip, userAgent and the subdomain's slug.
 * - The auth and membership guards fill in user, membership and firm.
 * - Background jobs use `runAsFirm` to act for one firm with no user.
 */
export interface RequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
  /** Slug read from the Host header; not yet checked against the user's memberships. */
  subdomainSlug?: string | null;
  user?: ContextUser;
  /** Refresh-token family of the current login, from the access token's `sid`. */
  sessionId?: string;
  /** Which of the browser's signed-in accounts (0–4) this request acts as. */
  accountSlot?: number;
  membership?: ContextMembership;
  /** Set only after the membership for this firm has been checked. Prisma scopes by this. */
  firm?: ContextFirm;
  /** "system" for background jobs and seeds, so audit entries can say who acted. */
  actor?: 'user' | 'system';
}

const storage = new AsyncLocalStorage<RequestContext>();

export const RequestContextStore = {
  run<T>(context: RequestContext, fn: () => T): T {
    return storage.run(context, fn);
  },

  get(): RequestContext | undefined {
    return storage.getStore();
  },

  /** Returns the active firm id, or undefined if no firm has been resolved. */
  firmId(): string | undefined {
    return storage.getStore()?.firm?.id;
  },
};

/**
 * Runs `fn` as a background actor for one firm. The scoped Prisma client then only sees that
 * firm's rows. Use in jobs (reminders, digests, text extraction) and in tests.
 *
 * Prisma queries are lazy: they read the firm when awaited, not when built. So this awaits `fn`'s
 * result *inside* the context. Never build a query in one firm's context and await it elsewhere.
 */
export async function runAsFirm<T>(
  firm: Pick<ContextFirm, 'id'> & Partial<ContextFirm>,
  fn: () => T | PromiseLike<T>,
): Promise<T> {
  return storage.run(
    {
      requestId: `system:${crypto.randomUUID()}`,
      actor: 'system',
      firm: {
        id: firm.id,
        slug: firm.slug ?? '',
        subscriptionStatus: firm.subscriptionStatus ?? 'ACTIVE',
        plan: firm.plan ?? null,
      },
    },
    async () => await fn(),
  );
}

/**
 * Runs `fn` as one member of one firm, outside a request: a background job acting for the person
 * who asked for it (an export). Services see the same currentMember() as in their request, so case
 * access and billing access apply unchanged. The caller must have checked the membership is active.
 */
export async function runAsMember<T>(
  who: { firm: ContextFirm; user: ContextUser; membership: ContextMembership },
  fn: () => T | PromiseLike<T>,
): Promise<T> {
  return storage.run(
    { requestId: `job:${crypto.randomUUID()}`, actor: 'user', ...who },
    async () => await fn(),
  );
}
