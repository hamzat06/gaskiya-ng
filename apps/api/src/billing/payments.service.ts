import { Injectable, Optional } from '@nestjs/common';
import { env } from '../config/env.js';
import { InspectorService } from '../inspector/inspector.service.js';
import { FakePaymentsDriver } from './fake.driver.js';
import { OffPaymentsDriver } from './off.driver.js';
import type { PaymentsDriver } from './payments.types.js';
import { PaystackDriver } from './paystack.driver.js';
import { logPlanCodeSources } from './plan-code-source.js';

/** Picks the driver from PAYMENTS_DRIVER. Inject this, then use `.driver`. */
@Injectable()
export class PaymentsService {
  readonly driver: PaymentsDriver;

  constructor(@Optional() private readonly inspector?: InspectorService) {
    const e = env();
    this.driver =
      e.PAYMENTS_DRIVER === 'paystack'
        ? new PaystackDriver(
            e.PAYSTACK_SECRET_KEY!,
            e.PAYSTACK_BASE_URL,
            (method, path, status, ms) =>
              this.record(
                `${method} ${path.replace(/\?.*$/, '')}`,
                status === 'error' ? 'FAILED' : String(status),
                {
                  method,
                  // Paths carry references and plan codes, never emails or card data.
                  path: path.replace(/\?.*$/, ''),
                  status,
                  durationMs: ms,
                },
              ),
          )
        : e.PAYMENTS_DRIVER === 'off'
          ? new OffPaymentsDriver()
          : new FakePaymentsDriver();
    if (e.PAYMENTS_DRIVER === 'paystack' || e.NODE_ENV !== 'test') logPlanCodeSources();
  }

  /** False while online payment isn't open (PAYMENTS_DRIVER=off). */
  get open(): boolean {
    return this.driver.name !== 'off';
  }

  get fake(): FakePaymentsDriver | null {
    return this.driver instanceof FakePaymentsDriver ? this.driver : null;
  }

  /** Inspector "Payments" tab: calls out and webhooks in. Never bodies, emails or card data. */
  record(
    summary: string,
    status: string,
    content: Record<string, unknown>,
    firmId?: string | null,
  ) {
    this.inspector?.record({
      type: 'PAYMENT',
      summary,
      status,
      content,
      ...(firmId !== undefined ? { firmId } : {}),
    });
  }
}
