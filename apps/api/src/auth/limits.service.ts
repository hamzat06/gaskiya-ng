import { Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service.js';

export const MAX_CODE_ATTEMPTS = 5;
export const RESEND_COOLDOWN_SECONDS = 60;
export const MAX_SENDS_PER_HOUR = 5;

/**
 * Redis counters for wrong-code attempts and resend pacing. Used identically for real and
 * non-existent accounts so the answers never reveal which is which.
 */
@Injectable()
export class LimitsService {
  constructor(private readonly redis: RedisService) {}

  async attempts(key: string): Promise<number> {
    return Number((await this.redis.client.get(`attempts:${key}`)) ?? 0);
  }

  async failAttempt(key: string, ttlSeconds: number): Promise<number> {
    const k = `attempts:${key}`;
    const n = await this.redis.client.incr(k);
    if (n === 1) await this.redis.client.expire(k, ttlSeconds);
    return n;
  }

  async resetAttempts(key: string): Promise<void> {
    await this.redis.client.del(`attempts:${key}`);
  }

  /** Counts one use of `key` in the current hour; true while still within `max`. */
  async takeHourly(key: string, max: number): Promise<boolean> {
    const k = `hourly:${key}`;
    const n = await this.redis.client.incr(k);
    if (n === 1) await this.redis.client.expire(k, 3600);
    return n <= max;
  }

  /** True if a send is allowed now (60-second gap, at most 5 an hour); records it if so. */
  async takeSendSlot(key: string): Promise<boolean> {
    const gap = await this.redis.client.set(
      `send-gap:${key}`,
      '1',
      'EX',
      RESEND_COOLDOWN_SECONDS,
      'NX',
    );
    if (gap !== 'OK') return false;
    const hourKey = `send-hour:${key}`;
    const n = await this.redis.client.incr(hourKey);
    if (n === 1) await this.redis.client.expire(hourKey, 3600);
    return n <= MAX_SENDS_PER_HOUR;
  }
}
