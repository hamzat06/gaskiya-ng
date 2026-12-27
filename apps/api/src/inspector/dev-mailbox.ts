import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';

export interface DevMail {
  id: string;
  to: string;
  template: string;
  subject: string;
  text: string;
  sentAt: string;
}

const MAX = 100;
const messages: DevMail[] = [];

/**
 * The inspector's Mail tab: full emails (codes and invite links included) so you can sign up and
 * invite people locally without a real inbox. This is the one exception to the inspector's
 * "never record codes" rule, so it is fenced in:
 * - only with NODE_ENV=development and EMAIL_DRIVER=log (nothing is really sent);
 * - kept in this process's memory (last 100), never written to the database or to Redis;
 * - gone when the API restarts; served only through the inspector's access guard.
 */
export const devMailbox = {
  get enabled(): boolean {
    const e = env();
    return e.NODE_ENV === 'development' && e.EMAIL_DRIVER === 'log';
  },

  add(mail: Omit<DevMail, 'id' | 'sentAt'>): void {
    if (!this.enabled) return;
    messages.unshift({ ...mail, id: randomUUID(), sentAt: new Date().toISOString() });
    if (messages.length > MAX) messages.length = MAX;
  },

  list(): DevMail[] {
    return this.enabled ? [...messages] : [];
  },

  clear(): void {
    messages.length = 0;
  },
};
