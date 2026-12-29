import { InjectQueue } from '@nestjs/bullmq';
import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { HealthResponse } from '@gaskiya/shared';
import type { Queue } from 'bullmq';
import type { Response } from 'express';
import { Public } from '../common/auth/decorators.js';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([
    p,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);

/**
 * Public liveness and dependency check for Railway and the uptime monitor.
 * Returns 503 when Postgres or Redis is down. Reveals nothing about firms or users.
 */
@Controller('health')
@Public()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUES.system) private readonly systemQueue: Queue,
  ) {}

  @Get()
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthResponse> {
    const [database, redis] = await Promise.all([
      withTimeout(this.prisma.unscoped.$queryRaw`SELECT 1`, 3000).then(
        () => 'up' as const,
        () => 'down' as const,
      ),
      withTimeout(
        this.systemQueue.client.then((c) => (c as unknown as { ping(): Promise<string> }).ping()),
        3000,
      ).then(
        () => 'up' as const,
        () => 'down' as const,
      ),
    ]);
    const ok = database === 'up' && redis === 'up';
    res.status(ok ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    res.setHeader('Cache-Control', 'no-store');
    return {
      status: ok ? 'ok' : 'degraded',
      checks: { database, redis },
      time: new Date().toISOString(),
      ...(env().NODE_ENV === 'development' || env().NODE_ENV === 'test'
        ? { databaseName: new URL(env().DATABASE_URL).pathname.slice(1) }
        : {}),
    };
  }
}
