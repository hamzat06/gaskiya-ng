import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { inspectorBus } from '../inspector/inspector.bus.js';
import { buildRelationMap, firmScopeExtension } from './firm-scope.extension.js';

export function createBaseClient(
  databaseUrl: string,
  options: { emitQueries?: boolean } = {},
): PrismaClient {
  if (!options.emitQueries) {
    return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  }
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
    log: [{ emit: 'event', level: 'query' }],
  });
  // SQL text only (with $1 placeholders). `e.params` holds client data and is never read.
  client.$on('query', (e) => inspectorBus.emit('query', { sql: e.query, durationMs: e.duration }));
  return client;
}

export function createScopedClient(base: PrismaClient) {
  return base.$extends(firmScopeExtension(buildRelationMap(base)));
}

export type ScopedPrismaClient = ReturnType<typeof createScopedClient>;

/** The scoped client inside `db.$transaction(async (tx) => …)`. Still firm-scoped. */
export type ScopedTx = Omit<
  ScopedPrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'
>;

/**
 * Serialises member and invite changes for one firm until the transaction ends, so two Admins
 * acting at once can't both take the last seat or both remove the last other Admin.
 */
export async function lockFirm(tx: ScopedTx, firmId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${firmId}::text, 7))`;
}
