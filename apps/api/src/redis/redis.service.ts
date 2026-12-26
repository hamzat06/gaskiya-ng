import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';

/** One shared Redis connection for small counters (attempt limits, cooldowns). */
@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client = new Redis(env().REDIS_URL, {
    keyPrefix: env().NODE_ENV === 'test' ? 'gaskiya-test:' : 'gaskiya:',
    family: 0,
    maxRetriesPerRequest: 3,
    lazyConnect: false,
  });

  async onModuleDestroy() {
    await this.client.quit();
  }
}
