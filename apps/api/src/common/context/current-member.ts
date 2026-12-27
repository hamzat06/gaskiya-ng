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
  };
}

export type CurrentMember = ReturnType<typeof currentMember>;
