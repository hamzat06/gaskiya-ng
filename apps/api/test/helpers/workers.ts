/**
 * Parallel test files (decided 29 Dec 2026): each Vitest worker gets its own database (a copy of
 * the migrated test database), its own Redis prefix (keys and BullMQ queues) and its own file
 * folder, so files running side by side never see each other's data. Within a file nothing
 * changes: firm isolation and case access are still tested inside one database.
 */

/** How many workers run test files at once (TEST_WORKERS, else 4 locally and 2 in CI). */
export function testWorkers(): number {
  return Number(process.env.TEST_WORKERS ?? (process.env.CI ? 2 : 4));
}

/** "…/gaskiya_test" → "…/gaskiya_w3_test". The name still ends in "_test". */
export function workerDatabaseUrl(baseUrl: string, worker: number | string): string {
  const u = new URL(baseUrl);
  const name = decodeURIComponent(u.pathname.slice(1));
  if (!name.endsWith('_test'))
    throw new Error(`Refusing: database "${name}" does not end in "_test"`);
  u.pathname = `/${name.replace(/_test$/, `_w${worker}_test`)}`;
  return u.toString();
}
