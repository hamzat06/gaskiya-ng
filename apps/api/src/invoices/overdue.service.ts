import { Injectable, Logger } from '@nestjs/common';
import { lagosDateKey, REMINDER_DAYS_OVERDUE } from '@gaskiya/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { auditFirm } from '../audit/audit.js';
import { runAsFirm } from '../common/context/request-context.js';
import { dateKey, dateValue } from '../hearings/hearing-view.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InvoiceMailService } from './invoice-mail.service.js';

const DAY_MS = 86_400_000;
/** At least this long between two reminders for one invoice, so a late start never bunches them. */
const MIN_GAP_MS = 6 * DAY_MS;

/**
 * The daily invoice job (08:00 Lagos): marks sent and part-paid invoices past their due date as
 * overdue, then emails the client a reminder with the invoice attached: the day after the due
 * date, then 7 and 14 days later, at most 3. Skipped when the firm has reminders off, the
 * invoice has "Stop reminders", or the client has no email. Idempotent: each reminder has a
 * dedupe key, and the count only moves after the send.
 */
@Injectable()
export class OverdueService {
  private readonly logger = new Logger(OverdueService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: InvoiceMailService,
  ) {}

  async run(now = new Date()): Promise<{ marked: number; reminders: number }> {
    const today = lagosDateKey(now);
    const pastDue: Prisma.InvoiceWhereInput = {
      status: { in: ['SENT', 'PART_PAID', 'OVERDUE'] },
      deletedAt: null,
      cancelledAt: null,
      dueDate: { lt: dateValue(today) },
    };
    // Unscoped on purpose: a system job across firms. Ended or closed firms are left alone.
    const firms = await this.prisma.unscoped.invoice.findMany({
      where: { ...pastDue, firm: { subscriptionStatus: { not: 'EXPIRED' }, closedAt: null } },
      distinct: ['firmId'],
      select: { firmId: true },
    });
    let marked = 0;
    let reminders = 0;
    for (const { firmId } of firms) {
      await runAsFirm({ id: firmId }, async () => {
        const db = this.prisma.db;
        await db.$transaction(async (tx) => {
          const { count } = await tx.invoice.updateMany({
            where: { ...pastDue, status: { in: ['SENT', 'PART_PAID'] } },
            data: { status: 'OVERDUE' },
          });
          marked += count;
        });
        const firm = await db.firm.findFirstOrThrow({ select: { invoiceReminders: true } });
        if (!firm.invoiceReminders) return;
        const due = await db.invoice.findMany({
          where: {
            ...pastDue,
            status: 'OVERDUE',
            remindersOff: false,
            remindersSent: { lt: REMINDER_DAYS_OVERDUE.length },
            client: { deletedAt: null, email: { not: null } },
          },
          select: { id: true, dueDate: true, remindersSent: true, lastReminderAt: true },
        });
        for (const inv of due) {
          const daysOver = Math.round(
            (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dateKey(inv.dueDate)}T00:00:00Z`)) /
              DAY_MS,
          );
          const n = inv.remindersSent;
          if (daysOver < REMINDER_DAYS_OVERDUE[n]!) continue;
          if (inv.lastReminderAt && now.getTime() - inv.lastReminderAt.getTime() < MIN_GAP_MS)
            continue;
          const sent = await this.mail.deliver({
            firmId,
            invoiceId: inv.id,
            kind: 'reminder',
            key: `invoice-reminder:${inv.id}:${n + 1}`,
          });
          await db.$transaction(async (tx) => {
            const { count } = await tx.invoice.updateMany({
              where: { id: inv.id, remindersSent: n },
              data: { remindersSent: n + 1, lastReminderAt: now },
            });
            if (count && sent)
              await auditFirm(tx, {
                action: 'invoice.reminder_sent',
                entity: 'invoice',
                entityId: inv.id,
                changes: { reminder: n + 1 },
              });
          });
          if (sent) reminders++;
        }
      });
    }
    if (marked || reminders)
      this.logger.log(`invoices: ${marked} marked overdue, ${reminders} reminders sent`);
    return { marked, reminders };
  }
}
