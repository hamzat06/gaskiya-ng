import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { buildRelationMap, firmScopeExtension } from './firm-scope.extension.js';

export function createBaseClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
}

export function createScopedClient(base: PrismaClient) {
  return base.$extends(firmScopeExtension(buildRelationMap(base)));
}

export type ScopedPrismaClient = ReturnType<typeof createScopedClient>;
