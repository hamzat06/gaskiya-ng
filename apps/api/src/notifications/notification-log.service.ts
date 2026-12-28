import { Injectable, Logger } from '@nestjs/common';
import type { NotificationChannel } from '../../generated/prisma/enums.js';
import { Prisma } from '../../generated/prisma/client.js';
import { InspectorService } from '../inspector/inspector.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Failures where the provider may still have sent the message. Never claimed again. */
export const UNKNOWN_OUTCOME = 'Unknown outcome';

export type FinalStatus = 'LOGGED' | 'SENT' | 'FAILED' | 'SKIPPED';

export interface LogEntry {
  channel: NotificationChannel;
  firmId: string | null;
  recipient: string;
  template: string;
  driver: string;
}

/**
 * NotificationLog for every channel (email, SMS, WhatsApp), and the matching inspector entry.
 * Records who, which template, driver and status. Never the message text, which can hold codes
 * or client details.
 */
@Injectable()
export class NotificationLogService {
  private readonly logger = new Logger(NotificationLogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inspector: InspectorService,
  ) {}

  /**
   * Claims a dedupe key before sending, so job retries and overlapping runs send once: a new
   * QUEUED row, or a FAILED one taken back for a retry. Null when the key was already used.
   */
  async claim(dedupeKey: string, entry: LogEntry): Promise<string | null> {
    try {
      const row = await this.prisma.unscoped.notificationLog.create({
        data: { ...entry, status: 'QUEUED', dedupeKey },
        select: { id: true },
      });
      return row.id;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
      const retry = await this.prisma.unscoped.notificationLog.updateMany({
        // Not "Unknown outcome": the provider may have sent it, and a second send would repeat it.
        where: { dedupeKey, status: 'FAILED', NOT: { error: { startsWith: UNKNOWN_OUTCOME } } },
        data: { status: 'QUEUED', error: null },
      });
      if (!retry.count) return null;
      const row = await this.prisma.unscoped.notificationLog.findUnique({
        where: { dedupeKey },
        select: { id: true },
      });
      return row?.id ?? null;
    }
  }

  /** Writes the outcome: updates the claimed row, or adds one for an unkeyed send. */
  async finish(
    claimedId: string | null,
    entry: LogEntry,
    outcome: { status: FinalStatus; providerRef?: string | null; error?: string | null },
  ): Promise<void> {
    const { status, providerRef = null, error = null } = outcome;
    const write = claimedId
      ? this.prisma.unscoped.notificationLog.update({
          where: { id: claimedId },
          data: { status, providerRef, error },
        })
      : this.prisma.unscoped.notificationLog.create({
          data: { ...entry, status, providerRef, error },
        });
    await write.catch((e: Error) => this.logger.warn(`NotificationLog write failed: ${e.message}`));

    this.inspector.record({
      type: 'NOTIFICATION',
      summary: `${entry.channel} ${entry.template} → ${entry.recipient}`,
      status,
      firmId: entry.firmId,
      content: { ...entry, status, providerRef, error },
    });
  }
}
