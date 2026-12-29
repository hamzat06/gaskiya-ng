import { cleanUp, lagosDateKey } from '@gaskiya/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CheckFacts } from './check.js';
import type { ReadWorkbook } from './read-workbook.js';

/** How close an existing client's name must be to ask "is this the same client?" (the conflict check's "very close"). */
const CLOSE_NAME = 0.6;

/**
 * Everything the checker compares the file with, for the firm in the request (or job) context.
 * Reads through the firm-scoped client; the one raw query names the firm itself.
 */
export async function loadFacts(
  prisma: PrismaService,
  firmId: string,
  importer: CheckFacts['importer'],
  wb: ReadWorkbook,
): Promise<CheckFacts> {
  const db = prisma.db;
  const [clients, cases, courts, judges, members] = await Promise.all([
    db.client.findMany({
      select: { id: true, name: true, nameNorm: true, deletedAt: true, createdAt: true },
    }),
    db.case.findMany({
      select: { title: true, suitNumberNorm: true, clientId: true, deletedAt: true },
    }),
    db.court.findMany({
      select: { id: true, courtType: true, state: true, division: true, name: true },
    }),
    db.judge.findMany({
      where: { OR: [{ addedByFirmId: null }, { addedByFirmId: firmId }] },
      select: { id: true, courtId: true, name: true, nameNorm: true },
    }),
    db.membership.findMany({
      where: { status: 'ACTIVE', user: { status: 'ACTIVE' } },
      select: { id: true, user: { select: { fullName: true } } },
    }),
  ]);

  // Very close existing names for the sheet's new names (pg_trgm, like the conflict check).
  const known = new Set(clients.map((c) => c.nameNorm));
  const names = [...new Set(wb.clients.map((r) => String(r.cells.name ?? '').trim()))].filter(
    (n) => n.length >= 2 && !known.has(cleanUp(n)),
  );
  const close = new Map<string, { id: string; name: string }[]>();
  if (names.length) {
    // Unscoped raw SQL: the firm is named explicitly.
    const rows = await prisma.unscoped.$queryRaw<{ typed: string; id: string; name: string }[]>`
      SELECT n.typed, c.id, c.name
        FROM unnest(${names}::text[]) AS n(typed)
        JOIN clients c ON c.firm_id = ${firmId}::uuid AND c.deleted_at IS NULL AND c.name % n.typed
       WHERE similarity(c.name, n.typed) >= ${CLOSE_NAME}
       ORDER BY n.typed, similarity(c.name, n.typed) DESC`;
    for (const r of rows) {
      const k = cleanUp(r.typed);
      const list = close.get(k) ?? [];
      if (list.length < 3) close.set(k, [...list, { id: r.id, name: r.name }]);
    }
  }

  return {
    today: lagosDateKey(),
    importer,
    clients: clients.map((c) => ({
      id: c.id,
      name: c.name,
      nameNorm: c.nameNorm,
      deleted: !!c.deletedAt,
      createdAt: c.createdAt,
    })),
    close,
    cases: cases.map((c) => ({
      title: c.title,
      suitNorm: c.suitNumberNorm,
      clientId: c.clientId,
      deleted: !!c.deletedAt,
    })),
    courts,
    judges,
    members: members.map((m) => ({
      membershipId: m.id,
      name: m.user.fullName,
      nameNorm: cleanUp(m.user.fullName),
    })),
  };
}
