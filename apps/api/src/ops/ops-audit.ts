import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';

type Db = Pick<PrismaClient, 'operatorAuditLog'> | Prisma.TransactionClient;

export interface OpsAuditEntry {
  operator: { id: string; name: string } | null;
  action: string;
  firmId?: string | null;
  /** e.g. "enquiry:<id>" or a masked email. Never client data. */
  target?: string | null;
  reason?: string | null;
  detail?: Record<string, unknown> | null;
  ip?: string | null;
}

/** Every operator action. Insert-only: the database refuses UPDATE, DELETE and TRUNCATE. */
export async function opsAudit(db: Db, e: OpsAuditEntry): Promise<void> {
  await db.operatorAuditLog.create({
    data: {
      operatorId: e.operator?.id ?? null,
      operatorName: e.operator?.name ?? 'Unknown',
      action: e.action,
      firmId: e.firmId ?? null,
      target: e.target ?? null,
      reason: e.reason ?? null,
      detail: (e.detail ?? undefined) as Prisma.InputJsonValue | undefined,
      ip: e.ip?.slice(0, 64) ?? null,
    },
  });
}
