import type { PrismaClient } from '../../generated/prisma/client.js';

/**
 * Storage used, per firm: every document's size, Trash included. The same sum as Settings →
 * Storage and the upload limit (DocumentsService.usage / usedBytes). Unscoped on purpose: the
 * console reads many firms at once, by firm_id, sizes only.
 */
export async function storageUsedByFirm(
  db: Pick<PrismaClient, 'document'>,
  firmIds: string[],
): Promise<Map<string, number>> {
  if (!firmIds.length) return new Map();
  const rows = await db.document.groupBy({
    by: ['firmId'],
    where: { firmId: { in: firmIds } },
    _sum: { sizeBytes: true },
  });
  return new Map(rows.map((r) => [r.firmId, Number(r._sum.sizeBytes ?? 0n)]));
}
