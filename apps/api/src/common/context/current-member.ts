import { RequestContextStore } from './request-context.js';
import { Errors } from '../http/app-error.js';

/** The signed-in member of the request's firm. Throws if the membership guard didn't run. */
export function currentMember() {
  const ctx = RequestContextStore.get();
  if (!ctx?.firm || !ctx.user || !ctx.membership) throw Errors.noFirmAccess();
  return {
    firm: ctx.firm,
    firmId: ctx.firm.id,
    userId: ctx.user.id,
    userName: ctx.user.fullName,
    membershipId: ctx.membership.id,
    role: ctx.membership.role,
    isAdmin: ctx.membership.role === 'ADMIN',
    /** False once the subscription has ended (read-only). Turns off every can* flag sent to the app. */
    canWrite: ctx.firm.subscriptionStatus !== 'EXPIRED',
  };
}

export type CurrentMember = ReturnType<typeof currentMember>;
