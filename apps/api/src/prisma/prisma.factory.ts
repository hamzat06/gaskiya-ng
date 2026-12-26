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
