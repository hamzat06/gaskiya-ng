import { createHash } from 'node:crypto';
import {
  Controller,
  Headers,
  HttpCode,
  Logger,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { NoFirm, Public } from '../common/auth/decorators.js';
import { AppError } from '../common/http/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BillingService } from './billing.service.js';
import { PaymentsService } from './payments.service.js';

interface PaystackEvent {
  event?: string;
  data?: {
    reference?: string;
    /** In kobo. */
    amount?: number;
    subscription_code?: string;
    plan?: { plan_code?: string } | null;
    customer?: { customer_code?: string };
    subscription?: { subscription_code?: string };
  };
}

/**
 * Paystack webhooks (SPEC: successful charge, failed payment, subscription disabled).
 * Signed with HMAC-SHA512 of the raw body; anything unsigned is refused. Each delivery is
 * processed once (billing_events), and every handler is idempotent anyway.
 */
@Controller('billing')
@Public()
@NoFirm()
@SkipThrottle()
export class WebhookController {
  private readonly logger = new Logger(WebhookController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly billing: BillingService,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-paystack-signature') signature: string | undefined,
  ): Promise<{ ok: true }> {
    const raw = req.rawBody;
    if (!raw || !this.payments.driver.verifySignature(raw, signature)) {
      this.payments.record('webhook (bad signature)', 'REFUSED', {}, null);
      throw new AppError('FORBIDDEN', 401, 'Invalid signature.');
    }
    const body = JSON.parse(raw.toString('utf8')) as PaystackEvent;
    const event = String(body.event ?? 'unknown').slice(0, 60);
    const key = createHash('sha256').update(raw).digest('hex');

    // Unscoped: a system table, written before we know the firm.
    const fresh = await this.prisma.unscoped.billingEvent
      .create({ data: { key, event }, select: { id: true } })
      .catch(() => null);
    if (!fresh) {
      this.payments.record(`webhook ${event}`, 'DUPLICATE', { event }, null);
      return { ok: true };
    }
    try {
      const firmId = await this.handle(event, body.data ?? {});
      await this.prisma.unscoped.billingEvent.update({
        where: { id: fresh.id },
        data: { firmId, processedAt: new Date() },
      });
      this.payments.record(`webhook ${event}`, firmId ? 'PROCESSED' : 'IGNORED', { event }, firmId);
      return { ok: true };
    } catch (e) {
      // Let Paystack retry: forget this delivery so the retry is processed.
      await this.prisma.unscoped.billingEvent
        .delete({ where: { id: fresh.id } })
        .catch(() => undefined);
      this.logger.error(`webhook ${event} failed: ${(e as Error).message}`);
      this.payments.record(`webhook ${event}`, 'FAILED', { event }, null);
      throw e;
    }
  }

  private async handle(
    event: string,
    d: NonNullable<PaystackEvent['data']>,
  ): Promise<string | null> {
    switch (event) {
      case 'charge.success': {
        if (d.reference?.startsWith('gsk_co_')) {
          return this.billing.asFirmOf({ reference: d.reference }, async () => {
            await this.billing.completeCheckout(d.reference!);
          });
        }
        // A renewal: Paystack charged a subscription.
        const planCode = d.plan?.plan_code;
        const customerCode = d.customer?.customer_code;
        if (planCode && customerCode) {
          return this.billing.asFirmOf({ customerCode, planCode }, () =>
            this.billing.renewed(new Date(), {
              reference: d.reference,
              amountKobo: typeof d.amount === 'number' ? d.amount : undefined,
            }),
          );
        }
        return null;
      }
      case 'invoice.payment_failed': {
        const code = d.subscription?.subscription_code;
        if (!code) return null;
        return this.billing.asFirmOf({ subscriptionCode: code }, () =>
          this.billing.renewalFailed(),
        );
      }
      case 'subscription.disable':
      case 'subscription.not_renew': {
        const code = d.subscription_code;
        if (!code) return null;
        return this.billing.asFirmOf({ subscriptionCode: code }, () =>
          this.billing.renewalsStopped(code),
        );
      }
      default:
        return null;
    }
  }
}
