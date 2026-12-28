import { z } from 'zod';
import { AnyPassword, Email, FullName, NewPassword } from './auth.js';
import { MembershipStatus, Role } from './enums.js';

/**
 * How a person's name is shown on firm records once they have left (SPEC "Removing someone"):
 * "Name (account closed)" if they closed their account, "Name (former member)" if they are no
 * longer active in this firm.
 */
export function personLabel(
  name: string,
  opts: { accountClosed?: boolean; formerMember?: boolean } = {},
): string {
  if (opts.accountClosed) return `${name} (account closed)`;
  if (opts.formerMember) return `${name} (former member)`;
  return name;
}

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Admin',
  LAWYER: 'Lawyer',
  STAFF: 'Staff',
};

const Id = z.uuid();
/** Invite link token: 32 random bytes, base64url. */
export const InviteToken = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'This invite link is not valid.');

// ───────────── Seats ─────────────

export const Seats = z.object({
  /** Active members plus pending, unexpired invites. */
  used: z.number().int(),
  /** null = unlimited. */
  limit: z.number().int().nullable(),
});
export type Seats = z.infer<typeof Seats>;

// ───────────── Invites (Admin) ─────────────

export const CreateInviteBody = z.object({ email: Email, role: Role });
export type CreateInviteBody = z.input<typeof CreateInviteBody>;

export const InviteInfo = z.object({
  id: z.string(),
  email: z.string(),
  role: Role,
  invitedByName: z.string(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  expired: z.boolean(),
});
export type InviteInfo = z.infer<typeof InviteInfo>;

export const InvitesResponse = z.object({ invites: z.array(InviteInfo), seats: Seats });
export type InvitesResponse = z.infer<typeof InvitesResponse>;

// ───────────── Invites (the invitee) ─────────────

export const InviteTokenBody = z.object({ token: InviteToken });
export type InviteTokenBody = z.input<typeof InviteTokenBody>;

export const InviteStatus = z.enum(['PENDING', 'EXPIRED', 'CANCELLED', 'ACCEPTED']);
export type InviteStatus = z.infer<typeof InviteStatus>;

/**
 * What the invite page shows. Only the holder of the link (sent to the invitee's inbox) gets this,
 * so `accountExists` tells them nothing their own inbox didn't. The inviting Admin never sees it.
 */
export const InviteLookupResponse = z.object({
  status: InviteStatus,
  firmName: z.string(),
  role: Role,
  invitedByName: z.string(),
  email: z.string(),
  /** Only meaningful while PENDING. */
  accountExists: z.boolean(),
});
export type InviteLookupResponse = z.infer<typeof InviteLookupResponse>;

/**
 * Pending invites to the signed-in person's own (verified) email, for "Invites for you" in the
 * firm switcher. A verified email proves the inbox as much as the link in the invite does.
 */
export const MyInvite = z.object({
  id: z.string(),
  firmName: z.string(),
  role: Role,
  invitedByName: z.string(),
  expiresAt: z.iso.datetime(),
});
export type MyInvite = z.infer<typeof MyInvite>;

export const MyInvitesResponse = z.object({ invites: z.array(MyInvite) });
export type MyInvitesResponse = z.infer<typeof MyInvitesResponse>;

export const AcceptInviteNewBody = z.object({
  token: InviteToken,
  fullName: FullName,
  password: NewPassword,
});
export type AcceptInviteNewBody = z.input<typeof AcceptInviteNewBody>;

// ───────────── Members ─────────────

export const MemberInfo = z.object({
  membershipId: z.string(),
  fullName: z.string(),
  /** fullName with "(former member)" or "(account closed)" when that applies. */
  displayName: z.string(),
  /** null once the account is closed. */
  email: z.string().nullable(),
  role: Role,
  status: MembershipStatus,
  accountClosed: z.boolean(),
  isYou: z.boolean(),
  joinedAt: z.iso.datetime(),
  deactivatedAt: z.iso.datetime().nullable(),
  deactivatedByName: z.string().nullable(),
  /** Two-step login is on for this person's account (Admins see this to help a member who lost their phone). */
  twoStepEnabled: z.boolean(),
  /** Staff only: sees every sent invoice and records payments. Always false for other roles. */
  billingAccess: z.boolean(),
});
export type MemberInfo = z.infer<typeof MemberInfo>;

export const MembersResponse = z.object({ members: z.array(MemberInfo), seats: Seats });
export type MembersResponse = z.infer<typeof MembersResponse>;

export const ChangeRoleBody = z.object({ role: Role });
export type ChangeRoleBody = z.input<typeof ChangeRoleBody>;

/** An Admin gives a Staff member Billing access, or takes it away. */
export const BillingAccessBody = z.object({ on: z.boolean() });
export type BillingAccessBody = z.input<typeof BillingAccessBody>;

/** Everything the Admin must hand over before removing someone. */
export const RemovalPreview = z.object({
  member: z.object({ membershipId: z.string(), fullName: z.string(), role: Role }),
  cases: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      suitNumber: z.string().nullable(),
      /** Other people already on the case. */
      otherAssignees: z.array(z.object({ membershipId: z.string(), fullName: z.string() })),
      upcomingHearings: z.array(z.object({ id: z.string(), startsAt: z.iso.datetime() })),
    }),
  ),
  /** Active members who can take the cases over. */
  candidates: z.array(z.object({ membershipId: z.string(), fullName: z.string(), role: Role })),
});
export type RemovalPreview = z.infer<typeof RemovalPreview>;

export const RemoveMemberBody = z.object({
  reassignments: z
    .array(z.object({ caseId: Id, toMembershipId: Id }))
    .max(5000)
    .refine((r) => new Set(r.map((x) => x.caseId)).size === r.length, 'Each case once'),
});
export type RemoveMemberBody = z.input<typeof RemoveMemberBody>;

// ───────────── Your own account ─────────────

export const CloseAccountBody = z.object({ password: AnyPassword });
export type CloseAccountBody = z.input<typeof CloseAccountBody>;
