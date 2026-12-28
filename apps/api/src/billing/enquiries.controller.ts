import { applyDecorators, Body, Controller, HttpCode, Post, SetMetadata } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { EnterpriseEnquiryBody, type EnterpriseEnquiryResponse } from '@gaskiya/shared';
import type { z } from 'zod';
import { AllowWhenExpired, AUTH_LIMITED, Public, Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { EnquiriesService } from './enquiries.service.js';

/** 5 an hour per internet address: enough for a real person, too few to flood hello@. */
const EnquiryRateLimit = () =>
  applyDecorators(
    SetMetadata(AUTH_LIMITED, true),
    Throttle({ default: { limit: 5, ttl: 3_600_000 } }),
  );

type Body = z.output<typeof EnterpriseEnquiryBody>;

/** "Talk to us" on the pricing table: anyone, no account needed. */
@Controller('enquiries')
export class PublicEnquiriesController {
  constructor(private readonly enquiries: EnquiriesService) {}

  @Post('enterprise')
  @Public()
  @EnquiryRateLimit()
  @HttpCode(200)
  enterprise(
    @Body(new ZodPipe(EnterpriseEnquiryBody)) body: Body,
  ): Promise<EnterpriseEnquiryResponse> {
    return this.enquiries.enterprise(body);
  }
}

/** The same form on Settings → Billing: an Admin, so the email says which firm it's from. */
@Controller('billing')
@Roles('ADMIN')
@AllowWhenExpired()
export class FirmEnquiriesController {
  constructor(private readonly enquiries: EnquiriesService) {}

  @Post('enterprise-enquiry')
  @EnquiryRateLimit()
  @HttpCode(200)
  enterprise(
    @Body(new ZodPipe(EnterpriseEnquiryBody)) body: Body,
  ): Promise<EnterpriseEnquiryResponse> {
    return this.enquiries.enterprise(body);
  }
}
