import { Injectable, Logger } from '@nestjs/common';
import {
  cleanUp,
  type CloseFirmBody,
  FIRM_CLOSE_DAYS,
  formatDate,
  type ReopenFirmBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { auditFirm, auditUnscoped } from '../audit/audit.js';
import { confirmPassword } from '../auth/confirm-password.js';
import { LimitsService } from '../auth/limits.service.js';
import { PasswordsService } from '../auth/passwords.service.js';
import { BillingService } from '../billing/billing.service.js';
import { currentMember } from '../common/context/current-member.js';
import { Errors } from '../common/http/app-error.js';
import { firmUrl } from '../common/urls.js';
import { EmailService } from '../notifications/email.service.js';
import { firmClosedTemplate, firmReopenedTemplate } from '../notifications/email.templates.js';
import { lockFirm } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { LOGO_PATH, logoKey } from './firm-settings.service.js';

const DAY_MS = 864e5;

/**
 * Closing a firm (Settings → Firm, Admins). Closed: nobody can open it except its Admins, to
 * reopen it, and no reminders or emails go out. After FIRM_CLOSE_DAYS the daily job deletes its
 * records and files for good. The firm row stays as a stub (no name, slug freed) because the
 * audit log can't be deleted and Gaskiya keeps its own subscription payment records.
 */
@Injectable()
export class FirmClosureService {
  private readonly logger = new Logger(FirmClosureService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordsService,
    private readonly limits: LimitsService,
    private readonly billing: BillingService,
    private readonly email: EmailService,
    private readonly storage: StorageService,
  ) {}

  async close(body: z.output<typeof CloseFirmBody>): Promise<void> {
    const me = currentMember();
    const firm = await this.prisma.db.firm.findFirstOrThrow({
      select: { name: true, slug: true, closedAt: true },
    });
    if (firm.closedAt) throw Errors.conflict('This firm is already closed.');
    if (cleanUp(body.firmName) !== cleanUp(firm.name)) {
      throw Errors.validation({ firmName: [`Type ${firm.name} exactly as it is written.`] });
    }
    await this.checkPassword(me.userId, body.password);

    // No more renewals. The subscription stays cancelled if the firm is reopened.
    await this.billing.cancel({ firmClosing: true });
    const now = new Date();
    const purgeAfter = new Date(now.getTime() + FIRM_CLOSE_DAYS * DAY_MS);
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, me.firmId);
      await tx.firm.update({
        where: { id: me.firmId },
        data: { closedAt: now, closedById: me.userId, closedByName: me.userName, purgeAfter },
      });
      // Nobody can accept an invite into a closed firm.
      await tx.invite.updateMany({
        where: { acceptedAt: null, cancelledAt: null },
        data: { cancelledAt: now },
      });
      await auditFirm(tx, {
        action: 'firm.closed',
        entity: 'firm',
        entityId: me.firmId,
        changes: { purgeAfter: purgeAfter.toISOString() },
      });
    });
    await this.tellMembers((m) =>
      firmClosedTemplate({
        name: m.fullName,
        firmName: firm.name,
        adminName: me.userName,
        purgeOn: formatDate(purgeAfter),
        isAdmin: m.role === 'ADMIN',
        firmUrl: firmUrl(firm.slug, '/'),
      }),
    );
  }

  /** Admins, until the records are deleted. Everything comes back; the plan stays cancelled. */
  async reopen(body: z.output<typeof ReopenFirmBody>): Promise<void> {
    const me = currentMember();
    await this.checkPassword(me.userId, body.password);
    const firm = await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, me.firmId);
      const firm = await tx.firm.findFirstOrThrow({
        select: { name: true, slug: true, closedAt: true },
      });
      if (!firm.closedAt) throw Errors.conflict('This firm is not closed.');
      await tx.firm.update({
        where: { id: me.firmId },
        data: { closedAt: null, closedById: null, closedByName: null, purgeAfter: null },
      });
      await auditFirm(tx, { action: 'firm.reopened', entity: 'firm', entityId: me.firmId });
      return firm;
    });
    await this.tellMembers((m) =>
      firmReopenedTemplate({
        name: m.fullName,
        firmName: firm.name,
        adminName: me.userName,
        firmUrl: firmUrl(firm.slug, '/'),
      }),
    );
  }

  /**
   * The daily job: deletes for good every firm closed more than FIRM_CLOSE_DAYS ago. Idempotent:
   * files go first, so a storage failure leaves the rows for the retry; a purged firm is skipped.
   */
  async purgeDue(now = new Date()): Promise<number> {
    // Unscoped on purpose: a system job across firms, and the closed firm's rows by firm_id.
    const due = await this.prisma.unscoped.firm.findMany({
      where: { purgeAfter: { lte: now }, closedAt: { not: null }, purgedAt: null },
      select: { id: true, logoUrl: true },
    });
    for (const f of due) {
      const db = this.prisma.unscoped;
      const docs = await db.document.findMany({
        where: { firmId: f.id },
        select: { storageKey: true },
      });
      for (const d of docs) await this.storage.delete(d.storageKey);
      // Excel imports and exports hold client data too.
      const transfers = [
        ...(await db.dataImport.findMany({ where: { firmId: f.id }, select: { fileKey: true } })),
        ...(await db.dataExport.findMany({ where: { firmId: f.id }, select: { fileKey: true } })),
      ];
      for (const t of transfers) if (t.fileKey) await this.storage.delete(t.fileKey);
      // Writes that never finished (their keys were recorded first).
      const pending = await db.pendingUpload.findMany({
        where: { firmId: f.id },
        select: { storageKey: true },
      });
      for (const p of pending) await this.storage.delete(p.storageKey);
      const logo = f.logoUrl ? LOGO_PATH.exec(f.logoUrl) : null;
      if (logo) await this.storage.delete(logoKey(logo[1]!, `${logo[2]}.${logo[3]}`));

      const firmId = f.id;
      await db.$transaction(async (tx) => {
        // Leaves first; cases take their parties, assignments, hearings, notes and documents.
        await tx.pendingUpload.deleteMany({ where: { firmId } });
        await tx.dataImport.deleteMany({ where: { firmId } });
        await tx.dataExport.deleteMany({ where: { firmId } });
        await tx.payment.deleteMany({ where: { firmId } });
        await tx.invoice.deleteMany({ where: { firmId } });
        await tx.document.deleteMany({ where: { firmId } });
        await tx.case.deleteMany({ where: { firmId } });
        await tx.client.deleteMany({ where: { firmId } });
        await tx.judge.deleteMany({ where: { addedByFirmId: firmId } });
        await tx.invite.deleteMany({ where: { firmId } });
        await tx.notificationPreference.deleteMany({ where: { firmId } });
        await tx.notificationLog.deleteMany({ where: { firmId } });
        await tx.pushSubscription.deleteMany({ where: { firmId } });
        await tx.membership.deleteMany({ where: { firmId } });
        await tx.firm.update({
          where: { id: firmId },
          data: {
            name: 'Closed firm',
            slug: `closed-${firmId}`,
            email: '',
            phone: null,
            nbaNumber: null,
            address: null,
            city: null,
            state: null,
            logoUrl: null,
            brandColour: null,
            purgedAt: now,
          },
        });
        await auditUnscoped(
          tx,
          firmId,
          { id: null, name: 'System' },
          {
            action: 'firm.purged',
            entity: 'firm',
            entityId: firmId,
            changes: { files: docs.length },
          },
        );
      });
    }
    if (due.length) this.logger.log(`closed firms deleted: ${due.length}`);
    return due.length;
  }

  private async checkPassword(userId: string, password: string) {
    const user = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });
    await confirmPassword(
      { limits: this.limits, passwords: this.passwords },
      user,
      password,
      'password',
    );
  }

  /** One email to each active member with a confirmed address. Never blocks the change. */
  private async tellMembers(
    render: (m: { fullName: string; role: string }) => ReturnType<typeof firmClosedTemplate>,
  ) {
    const people = await this.prisma.db.membership.findMany({
      where: { status: 'ACTIVE', user: { status: 'ACTIVE', emailVerifiedAt: { not: null } } },
      select: { role: true, user: { select: { email: true, fullName: true } } },
    });
    for (const p of people) {
      if (!p.user.email) continue;
      this.email.sendInBackground({
        to: p.user.email,
        email: render({ fullName: p.user.fullName, role: p.role }),
      });
    }
  }
}
