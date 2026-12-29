import { createBaseClient, createScopedClient } from '../../src/prisma/prisma.factory.js';

export const unscoped = createBaseClient(process.env.DATABASE_URL!);
export const db = createScopedClient(unscoped);

/**
 * Empties every table except shared reference data. Triggers are switched off for this session
 * only, because the audit log's insert-only trigger also blocks TRUNCATE (as it should in the app).
 */
export async function resetDatabase() {
  const name = (await unscoped.$queryRaw<{ db: string }[]>`select current_database() as db`)[0]!.db;
  if (!name.endsWith('_test')) throw new Error(`resetDatabase refused on ${name}`);
  await unscoped.$transaction([
    unscoped.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`),
    unscoped.$executeRawUnsafe(`
      TRUNCATE audit_logs, notification_logs, notification_preferences, payments, invoice_items,
        invoices, subscriptions, document_texts, documents, case_notes, case_link_visits, case_link_codes, case_links, hearings, case_assignments,
        case_parties, cases, clients, invites, memberships, refresh_tokens, email_codes, judges,
        courts, firms, users, operator_audit_logs, operator_refresh_tokens, operator_users,
        backup_runs, metric_snapshots CASCADE`),
  ]);
}
