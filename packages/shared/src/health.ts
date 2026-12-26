import { z } from 'zod';

export const HealthResponse = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.object({
    database: z.enum(['up', 'down']),
    redis: z.enum(['up', 'down']),
  }),
  time: z.iso.datetime(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
