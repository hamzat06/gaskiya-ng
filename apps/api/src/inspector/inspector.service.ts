import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { InspectorEntry, InspectorEntryType, InspectorListQuery } from '@gaskiya/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { RequestContextStore } from '../common/context/request-context.js';
import { inspectorEnabled } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { inspectorBus, type QueryEvent } from './inspector.bus.js';
import { safeSql } from './redact.js';

export interface NewEntry {
  type: InspectorEntryType;
  summary: string;
  status?: string | null;
  durationMs?: number | null;
  content: Record<string, unknown>;
  /** Defaults to the current request id, firm and user from the request context. */
  batchId?: string | null;
  firmId?: string | null;
  userId?: string | null;
}

const RETENTION_MS = 48 * 3600 * 1000;
const FLUSH_EVERY_MS = 1000;
const MAX_BUFFER = 2000;

/**
 * Stores inspector entries. Entries are buffered in memory and written in batches, so recording
 * never slows a request down and a broken inspector never breaks the app: write errors are logged
 * and dropped. Its own writes are not recorded.
 */
@Injectable()
export class InspectorService implements OnModuleInit, OnModuleDestroy {
  readonly enabled = inspectorEnabled();
  private readonly logger = new Logger(InspectorService.name);
  private buffer: Prisma.InspectorEntryCreateManyInput[] = [];
  private timer?: NodeJS.Timeout;
  private flushing?: Promise<void>;
  private readonly onQuery = (e: QueryEvent) => this.recordQuery(e);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (!this.enabled) return;
    inspectorBus.on('query', this.onQuery);
    this.timer = setInterval(() => void this.flush(), FLUSH_EVERY_MS);
    this.timer.unref();
    this.logger.log('Inspector is recording (open /inspector on the API)');
  }

  async onModuleDestroy() {
    inspectorBus.off('query', this.onQuery);
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  record(entry: NewEntry): void {
    if (!this.enabled) return;
    if (this.buffer.length >= MAX_BUFFER) return; // shed load rather than grow without bound
    const ctx = RequestContextStore.get();
    this.buffer.push({
      type: entry.type,
      summary: entry.summary.slice(0, 500),
      status: entry.status ?? null,
      durationMs: entry.durationMs ?? null,
      content: entry.content as Prisma.InputJsonValue,
      batchId: entry.batchId !== undefined ? entry.batchId : (ctx?.requestId ?? null),
      firmId: entry.firmId !== undefined ? entry.firmId : (ctx?.firm?.id ?? null),
      userId: entry.userId !== undefined ? entry.userId : (ctx?.user?.id ?? null),
    });
  }

  private recordQuery({ sql, durationMs }: QueryEvent) {
    if (/\binspector_entries\b/.test(sql)) return; // our own writes and reads
    if (/^(BEGIN|COMMIT|ROLLBACK|SELECT 1)\b/i.test(sql.trim())) return;
    const verb = sql.trim().split(/\s+/)[0]!.toUpperCase();
    const table = /(?:FROM|INTO|UPDATE)\s+"public"\."(\w+)"/i.exec(sql)?.[1];
    this.record({
      type: 'QUERY',
      summary: table ? `${verb} ${table}` : verb,
      durationMs,
      status: durationMs >= 100 ? 'slow' : null,
      content: { sql: safeSql(sql) },
    });
  }

  async flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    if (this.buffer.length === 0) return;
    const batch = this.buffer;
    this.buffer = [];
    this.flushing = this.prisma.unscoped.inspectorEntry
      .createMany({ data: batch })
      .then(
        () => undefined,
        (err: Error) =>
          this.logger.warn(`Dropped ${batch.length} inspector entries: ${err.message}`),
      )
      .finally(() => (this.flushing = undefined));
    return this.flushing;
  }

  async prune(now = new Date()): Promise<number> {
    const { count } = await this.prisma.unscoped.inspectorEntry.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - RETENTION_MS) } },
    });
    return count;
  }

  async list(q: InspectorListQuery) {
    await this.flush();
    const where: Prisma.InspectorEntryWhereInput = {
      ...(q.type ? { type: q.type } : {}),
      ...(q.batchId ? { batchId: q.batchId } : {}),
      ...(q.before ? { id: { lt: q.before } } : {}),
    };
    const [rows, grouped] = await Promise.all([
      this.prisma.unscoped.inspectorEntry.findMany({
        where,
        orderBy: { id: q.batchId ? 'asc' : 'desc' },
        take: q.limit,
      }),
      this.prisma.unscoped.inspectorEntry.groupBy({ by: ['type'], _count: { _all: true } }),
    ]);
    const counts = { REQUEST: 0, QUERY: 0, JOB: 0, NOTIFICATION: 0, PAYMENT: 0, EXCEPTION: 0 };
    for (const g of grouped) counts[g.type] = g._count._all;
    return { entries: rows.map(toDto), counts };
  }

  async get(id: string): Promise<InspectorEntry | null> {
    await this.flush();
    const row = await this.prisma.unscoped.inspectorEntry.findUnique({ where: { id } });
    return row ? toDto(row) : null;
  }

  async clear(): Promise<void> {
    this.buffer = [];
    await this.prisma.unscoped.inspectorEntry.deleteMany();
  }
}

function toDto(row: {
  id: string;
  type: InspectorEntryType;
  batchId: string | null;
  firmId: string | null;
  userId: string | null;
  summary: string;
  status: string | null;
  durationMs: number | null;
  content: unknown;
  createdAt: Date;
}): InspectorEntry {
  return {
    ...row,
    content: (row.content ?? {}) as Record<string, unknown>,
    createdAt: row.createdAt.toISOString(),
  };
}
