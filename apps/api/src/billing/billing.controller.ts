import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import {
  type BillingPaymentsResponse,
  type BillingSummary,
  ChoosePlanBody,
  type ChoosePlanResponse,
  type PlanQuote,
  QuoteQuery,
  TestCheckoutBody,
  VerifyPaymentBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { AllowWhenExpired, Roles } from '../common/auth/decorators.js';
import { Errors } from '../common/http/app-error.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { env } from '../config/env.js';
import { BillingService } from './billing.service.js';
import { PaymentsService } from './payments.service.js';

/** Settings → Billing (SPEC roles: only Admins manage the subscription). Works while expired. */
@Controller('billing')
@Roles('ADMIN')
@AllowWhenExpired()
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly payments: PaymentsService,
  ) {}

  @Get()
  summary(): Promise<BillingSummary> {
    return this.billing.summary();
  }

  @Get('payments')
  paymentHistory(): Promise<BillingPaymentsResponse> {
    return this.billing.paymentHistory();
  }

  @Get('quote')
  quote(@Query(new ZodPipe(QuoteQuery)) q: z.output<typeof QuoteQuery>): Promise<PlanQuote> {
    return this.billing.quote(q.plan, q.interval);
  }

  @Post('choose')
  @HttpCode(200)
  choose(
    @Body(new ZodPipe(ChoosePlanBody)) body: z.output<typeof ChoosePlanBody>,
  ): Promise<ChoosePlanResponse> {
    return this.billing.choose(body.plan, body.interval, body.free);
  }

  /** The browser is back from checkout: finish it now rather than wait for the webhook. */
  @Post('verify')
  @HttpCode(200)
  async verify(
    @Body(new ZodPipe(VerifyPaymentBody)) body: z.output<typeof VerifyPaymentBody>,
  ): Promise<{ result: 'paid' | 'pending' | 'failed'; summary: BillingSummary }> {
    const result = await this.billing.completeCheckout(body.reference);
    return { result, summary: await this.billing.summary() };
  }

  @Post('cancel')
  @HttpCode(204)
  async cancel(): Promise<void> {
    await this.billing.cancel();
  }

  @Post('resume')
  @HttpCode(204)
  async resume(): Promise<void> {
    await this.billing.resume();
  }

  /** Undo a scheduled downgrade or interval change. */
  @Post('keep-current')
  @HttpCode(204)
  async keepCurrent(): Promise<void> {
    await this.billing.keepCurrent();
  }

  /** The test checkout page's "Pay" / "Decline" (PAYMENTS_DRIVER=fake, never in production). */
  @Post('test-checkout')
  @HttpCode(204)
  testCheckout(@Body(new ZodPipe(TestCheckoutBody)) body: z.output<typeof TestCheckoutBody>): void {
    const fake = this.payments.fake;
    if (!fake || env().NODE_ENV === 'production') throw Errors.notFound();
    if (!fake.complete(body.reference, body.outcome)) throw Errors.notFound();
  }
}
