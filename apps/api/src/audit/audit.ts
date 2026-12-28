import type { PrismaClient } from '../../generated/prisma/client.js';
import { RequestContextStore } from '../common/context/request-context.js';
import type { ScopedTx } from '../prisma/prisma.factory.js';

/**
 * Audit log writers. The log is insert-only (database triggers refuse update, delete and
 * truncate). The screen to read it comes in Phase 2; entries are recorded from now on.
 *
 * What goes in `changes`: field names, roles, statuses and counts. Never client text
 * (names, descriptions, note bodies) and never passwords, codes or tokens.
 */
export interface AuditEvent {
  /** `<entity>.<verb>`, e.g. `case.updated`, `member.role_changed`. */
  action: string;
  entity: string;
  entityId?: string | null;
  changes?: Record<string, unknown> | null;
}

/** Who acted, when it isn't the signed-in user (e.g. the person accepting an invite). */
export interface AuditActor {
  id: string | null;
  name: string | null;
}

/** A firm event, through the firm-scoped client (the extension fills firm_id). Call inside the write's transaction. */
export async function auditFirm(db: Pick<ScopedTx, 'auditLog'>, e: AuditEvent, by?: AuditActor) {
  const ctx = RequestContextStore.get();
  const firmId = ctx?.firm?.id;
  if (!firmId) throw new Error('auditFirm needs a firm in the request context');
  await db.auditLog.create({
    data: {
      firmId,
      userId: by ? by.id : (ctx?.user?.id ?? null),
      userName: by ? by.name : (ctx?.user?.fullName ?? (ctx?.actor === 'system' ? 'System' : null)),
      action: e.action,
      entity: e.entity,
      entityId: e.entityId ?? null,
      changes: (e.changes ?? undefined) as object | undefined,
      ip: ctx?.ip ?? null,
      userAgent: ctx?.userAgent ?? null,
    },
  });
}

/** An account event (sign-in, password, two-step…): no firm. Unscoped client on purpose. */
export function auditAccount(db: Pick<PrismaClient, 'auditLog'>, user: AuditActor, e: AuditEvent) {
  return auditUnscoped(db, null, user, e);
}

/**
 * For flows with no firm in the request yet (accepting an invite, signing up a firm): the firm
 * is named explicitly. Unscoped client on purpose; pass the transaction doing the write.
 */
export async function auditUnscoped(
  db: Pick<PrismaClient, 'auditLog'>,
  firmId: string | null,
  user: AuditActor,
  e: AuditEvent,
) {
  const ctx = RequestContextStore.get();
  await db.auditLog.create({
    data: {
      firmId,
      userId: user.id,
      userName: user.name,
      action: e.action,
      entity: e.entity,
      entityId: e.entityId ?? (firmId ? null : user.id),
      changes: (e.changes ?? undefined) as object | undefined,
      ip: ctx?.ip ?? null,
      userAgent: ctx?.userAgent ?? null,
    },
  });
}

/** The row for an account event, for batch transactions (`$transaction([...])`). */
export function accountEntry(userId: string, userName: string, action: string) {
  const ctx = RequestContextStore.get();
  return {
    firmId: null,
    userId,
    userName,
    action,
    entity: 'user',
    entityId: userId,
    ip: ctx?.ip ?? null,
    userAgent: ctx?.userAgent ?? null,
  };
}

/** Names of the keys whose values differ. Compares with JSON, so dates and nested values work. */
export function changedFields<T extends object>(before: T, after: Partial<T>): string[] {
  return Object.keys(after).filter(
    (k) =>
      JSON.stringify((before as Record<string, unknown>)[k] ?? null) !==
      JSON.stringify((after as Record<string, unknown>)[k] ?? null),
  );
}
