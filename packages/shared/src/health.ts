import { z } from 'zod';

export const HealthResponse = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.object({
    database: z.enum(['up', 'down']),
    redis: z.enum(['up', 'down']),
  }),
  time: z.iso.datetime(),
  /**
   * Development and test only: the database's name, so browser checks can make sure they run
   * against their own database (`pnpm dev:e2e`), never the developer's. Never sent when deployed.
   */
  databaseName: z.string().optional(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
