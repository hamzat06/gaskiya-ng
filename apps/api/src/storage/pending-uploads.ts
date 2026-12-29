import type { StoredFileKind } from '../../generated/prisma/client.js';
import type { ScopedTx } from '../prisma/prisma.factory.js';

/**
 * Upload intents (SPEC "Documents", storage check): record a key in the firm's scope *before*
 * writing its file, clear it in the same transaction that saves the file's own row. A key left
 * here marks a write that didn't finish; the weekly storage check deletes its file after 24 hours.
 */
export async function recordUpload(
  db: ScopedTx,
  firmId: string,
  storageKey: string,
  kind: StoredFileKind,
) {
  await db.pendingUpload.upsert({
    where: { storageKey },
    create: { firmId, storageKey, kind },
    update: {},
  });
}

export async function clearUpload(db: ScopedTx, storageKey: string) {
  await db.pendingUpload.deleteMany({ where: { storageKey } });
}
