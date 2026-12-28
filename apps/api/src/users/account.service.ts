import { LimitsService } from '../auth/limits.service.js';
import { confirmPassword } from '../auth/confirm-password.js';
import { accountEntry, auditAccount, auditFirm, changedFields } from '../audit/audit.js';
import { Injectable } from '@nestjs/common';
import {
  type ChangeEmailBody,
  type ChangePasswordBody,
  FIRM_CLOSE_DAYS,
  type UpdateProfileBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { env } from '../config/env.js';
import {
  changeEmailCodeTemplate,
  changeEmailInUseTemplate,
  emailChangedTemplate,
  passwordChangedTemplate,
} from '../notifications/email.templates.js';
import { codeError } from '../auth/auth.service.js';
import { CodesService } from '../auth/codes.service.js';
import { EmailService } from '../notifications/email.service.js';
import { PasswordsService } from '../auth/passwords.service.js';
import { SessionsService } from '../auth/sessions.service.js';
import { runAsFirm } from '../common/context/request-context.js';
import { Errors } from '../common/http/app-error.js';
import { MembersService } from '../memberships/members.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { revokePush } from '../notifications/push-revoke.js';

/**
 * Closing an account (SPEC "Closing a whole account erases email, password and phone; the firms'
 * records keep the stored name"). Decision 29 Dec: refused while the person is the last Admin of
 * a firm that has other members; allowed when they are its only member (the firm stays, empty).
 */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordsService,
    private readonly sessions: SessionsService,
    private readonly members: MembersService,
    private readonly email: EmailService,
    private readonly codes: CodesService,
    private readonly limits: LimitsService,
  ) {}

  private confirmPassword(
    user: { id: string; passwordHash: string | null },
    password: string,
    field: string,
  ): Promise<void> {
    return confirmPassword(
      { limits: this.limits, passwords: this.passwords },
      user,
      password,
      field,
    );
  }

  /**
   * A firm left with no active members (its only member closed their account) is closed, as if
   * an Admin had closed it: deleted for good after FIRM_CLOSE_DAYS unless support reopens it.
   */
  private async closeIfEmpty(firmId: string, user: { id: string; fullName: string }) {
    await this.prisma.db.$transaction(async (tx) => {
      const left = await tx.membership.count({ where: { status: 'ACTIVE' } });
      const firm = await tx.firm.findFirstOrThrow({ select: { closedAt: true } });
      if (left || firm.closedAt) return;
      const now = new Date();
      const purgeAfter = new Date(now.getTime() + FIRM_CLOSE_DAYS * 864e5);
      await tx.firm.update({
        where: { id: firmId },
        data: { closedAt: now, closedById: user.id, closedByName: user.fullName, purgeAfter },
      });
      await tx.invite.updateMany({
        where: { acceptedAt: null, cancelledAt: null },
        data: { cancelledAt: now },
      });
      await auditFirm(
        tx,
        {
          action: 'firm.closed',
          entity: 'firm',
          entityId: firmId,
          changes: { purgeAfter: purgeAfter.toISOString(), because: 'last member closed account' },
        },
        { id: user.id, name: user.fullName },
      );
    });
  }

  /** Name and phone. Notes, hearings and documents keep the name they were written under. */
  async updateProfile(userId: string, body: z.output<typeof UpdateProfileBody>): Promise<void> {
    const before = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: userId },
      select: { fullName: true, phone: true },
    });
    const fields = changedFields(before, { fullName: body.fullName, phone: body.phone });
    await this.prisma.unscoped.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { fullName: body.fullName, phone: body.phone },
      });
      if (fields.length)
        await auditAccount(
          tx,
          { id: userId, name: body.fullName },
          { action: 'account.profile_updated', entity: 'user', changes: { fields } },
        );
    });
  }

  /**
   * Changing the sign-in email, step 1. Needs the password; a code goes to the new address.
   * If that address already has an account, it gets a notice instead of a code, and the answer
   * here is the same either way (no endpoint reveals whether an email has an account).
   */
  async requestEmailChange(userId: string, body: z.output<typeof ChangeEmailBody>): Promise<void> {
    const user = await this.prisma.unscoped.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE') throw Errors.unauthenticated();
    await this.confirmPassword(user, body.password, 'password');
    if (body.newEmail === user.email) {
      throw Errors.validation({ newEmail: ['This is already your sign-in email.'] });
    }
    const taken = await this.prisma.unscoped.user.findUnique({
      where: { email: body.newEmail },
      select: { id: true },
    });
    if (taken) {
      this.email.sendInBackground({ to: body.newEmail, email: changeEmailInUseTemplate() });
      return;
    }
    const code = await this.codes.issue(userId, 'CHANGE_EMAIL', body.newEmail);
    this.email.sendInBackground({
      to: body.newEmail,
      email: changeEmailCodeTemplate(user.fullName, code),
    });
  }

  /**
   * Step 2: the code switches the sign-in email (now verified), signs out every other session,
   * and tells the old address. Returns the new email.
   */
  async confirmEmailChange(
    userId: string,
    sessionId: string | undefined,
    code: string,
  ): Promise<string> {
    const user = await this.prisma.unscoped.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE') throw Errors.unauthenticated();
    const { result, target } = await this.codes.checkWithTarget(userId, 'CHANGE_EMAIL', code);
    if (result !== 'ok' || !target) throw codeError(result === 'ok' ? 'invalid' : result);
    try {
      await this.prisma.unscoped.$transaction([
        this.prisma.unscoped.user.update({
          where: { id: userId },
          data: { email: target, emailVerifiedAt: new Date() },
        }),
        this.prisma.unscoped.refreshToken.updateMany({
          where: {
            userId,
            revokedAt: null,
            ...(sessionId ? { familyId: { not: sessionId } } : {}),
          },
          data: { revokedAt: new Date() },
        }),
        this.prisma.unscoped.sessionFirm.deleteMany({
          where: { userId, ...(sessionId ? { familyId: { not: sessionId } } : {}) },
        }),
        revokePush(this.prisma.unscoped, {
          userId,
          ...(sessionId ? { familyId: { not: sessionId } } : {}),
        }),
        this.prisma.unscoped.auditLog.create({
          data: accountEntry(userId, user.fullName, 'account.email_changed'),
        }),
      ]);
    } catch {
      // Someone signed up with that address in the meantime.
      throw Errors.conflict('This email can no longer be used. Choose another address.');
    }
    if (user.email) {
      this.email.sendInBackground({
        to: user.email,
        email: emailChangedTemplate(user.fullName, target, `${env().WEB_BASE_URL}/forgot-password`),
      });
    }
    return target;
  }

  /**
   * Needs the current password. Signs out every other session and emails a notice
   * (decision 5, 2 Jan); this session stays signed in.
   */
  async changePassword(
    userId: string,
    sessionId: string | undefined,
    body: z.output<typeof ChangePasswordBody>,
  ): Promise<void> {
    const user = await this.prisma.unscoped.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE') throw Errors.unauthenticated();
    await this.confirmPassword(user, body.currentPassword, 'currentPassword');
    if (body.currentPassword === body.newPassword) {
      throw Errors.validation({ newPassword: ['Choose a password you are not using now.'] });
    }
    const { passwordHash, usesTestPassword } = await this.passwords.hashNew(
      body.newPassword,
      'newPassword',
    );
    await this.prisma.unscoped.$transaction([
      this.prisma.unscoped.user.update({
        where: { id: userId },
        data: { passwordHash, usesTestPassword },
      }),
      this.prisma.unscoped.refreshToken.updateMany({
        where: { userId, revokedAt: null, ...(sessionId ? { familyId: { not: sessionId } } : {}) },
        data: { revokedAt: new Date() },
      }),
      this.prisma.unscoped.sessionFirm.deleteMany({
        where: { userId, ...(sessionId ? { familyId: { not: sessionId } } : {}) },
      }),
      revokePush(this.prisma.unscoped, {
        userId,
        ...(sessionId ? { familyId: { not: sessionId } } : {}),
      }),
      this.prisma.unscoped.auditLog.create({
        data: accountEntry(userId, user.fullName, 'account.password_changed'),
      }),
    ]);
    if (user.email) {
      const web = env().WEB_BASE_URL;
      this.email.sendInBackground({
        to: user.email,
        email: passwordChangedTemplate(user.fullName, `${web}/forgot-password`),
      });
    }
  }

  async close(userId: string, password: string): Promise<void> {
    const user = await this.prisma.unscoped.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE') throw Errors.unauthenticated();
    await this.confirmPassword(user, password, 'password');

    // The person's own memberships, across firms: unscoped on purpose.
    const memberships = await this.prisma.unscoped.membership.findMany({
      where: { userId, status: 'ACTIVE' },
      select: { id: true, role: true, firm: { select: { id: true, name: true } } },
    });

    // Check every firm first, so we don't leave some firms and then refuse.
    const blocked: string[] = [];
    for (const m of memberships.filter((x) => x.role === 'ADMIN')) {
      const [admins, others] = await runAsFirm(m.firm, () =>
        Promise.all([
          this.prisma.db.membership.count({
            where: { status: 'ACTIVE', role: 'ADMIN', user: { status: 'ACTIVE' } },
          }),
          this.prisma.db.membership.count({
            where: { status: 'ACTIVE', id: { not: m.id }, user: { status: 'ACTIVE' } },
          }),
        ]),
      );
      if (admins <= 1 && others > 0) blocked.push(m.firm.name);
    }
    if (blocked.length) {
      throw Errors.lastAdmin(
        `You're the only Admin of ${blocked.join(', ')}. Make someone else an Admin there first.`,
      );
    }

    // Each firm under its own lock (re-checks the last-Admin rule), then the account itself.
    for (const m of memberships) {
      await runAsFirm(m.firm, () => this.members.depart(m.id, userId, { soleMemberMayGo: true }));
      await runAsFirm(m.firm, () => this.closeIfEmpty(m.firm.id, user));
    }
    await this.prisma.unscoped.$transaction([
      this.prisma.unscoped.user.update({
        where: { id: userId },
        data: {
          email: null,
          passwordHash: null,
          phone: null,
          totpSecret: null,
          totpEnabledAt: null,
          totpLastStep: null,
          status: 'CLOSED',
          closedAt: new Date(),
        },
      }),
      this.prisma.unscoped.emailCode.deleteMany({ where: { userId } }),
      this.prisma.unscoped.backupCode.deleteMany({ where: { userId } }),
      this.prisma.unscoped.trustedDevice.deleteMany({ where: { userId } }),
      this.prisma.unscoped.auditLog.create({
        data: accountEntry(userId, user.fullName, 'account.closed'),
      }),
    ]);
    await this.sessions.revokeAllForUser(userId);
  }
}
