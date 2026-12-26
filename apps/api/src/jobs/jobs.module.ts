import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { env } from '../config/env.js';
import { DEFAULT_JOB_OPTIONS, QUEUES } from './queues.js';
import { SystemProcessor } from './system.processor.js';

export function redisConnection() {
  const url = new URL(env().REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    // Railway private networking is IPv6.
    family: 0,
    maxRetriesPerRequest: null,
  };
}

@Module({
  imports: [
    BullModule.forRoot({
      connection: redisConnection(),
      prefix: env().NODE_ENV === 'test' ? 'gaskiya-test' : 'gaskiya',
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    }),
    BullModule.registerQueue({ name: QUEUES.system }),
  ],
  providers: [SystemProcessor],
  exports: [BullModule],
})
export class JobsModule {}
