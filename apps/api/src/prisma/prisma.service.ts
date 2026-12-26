import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { inspectorEnabled } from '../config/env.js';
import { createBaseClient, createScopedClient, type ScopedPrismaClient } from './prisma.factory.js';

/**
 * Two clients, one connection pool:
 *
 * - `db`: firm-scoped. Use it for everything in a firm request. Every firm-owned query is
 *   filtered by the active firm; queries with no active firm throw.
 * - `unscoped`: no firm filter. Only for code that runs before a firm is known or across firms on
 *   purpose: sign-up, login, sessions, invites acceptance, the firm switcher, seeds and system jobs
 *   that then use `runAsFirm` for per-firm work. Every use should be easy to justify in review.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  readonly unscoped: PrismaClient;
  readonly db: ScopedPrismaClient;

  constructor() {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    this.unscoped = createBaseClient(url, { emitQueries: inspectorEnabled() });
    this.db = createScopedClient(this.unscoped);
  }

  async onModuleInit() {
    await this.unscoped.$connect();
  }

  async onModuleDestroy() {
    await this.unscoped.$disconnect();
  }
}
