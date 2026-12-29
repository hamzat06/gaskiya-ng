import { Body, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import {
  OpsAuditQuery,
  type OpsAuditPage,
  type OpsDashboard,
  OpsEnquiriesQuery,
  type OpsEnquiriesPage,
  OpsEnquiryHandledBody,
  OpsExtendTrialBody,
  type OpsFirmDetail,
  type OpsFirmsPage,
  type OpsFunnel,
  type OpsMetrics,
  OpsFirmsQuery,
  OpsFoundingBody,
  type OpsOperations,
  OpsResendBody,
  type OpsResendResult,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { type By, OpsActionsService } from './ops-actions.service.js';
import { OpsController, type OpsRequest } from './ops-guard.js';
import { OpsReadService } from './ops-read.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: 404 });
const by = (req: OpsRequest): By => ({ operator: req.operator!, ip: req.opsIp });

/** The console's screens and actions. Signed-in operators only (OpsGuard). */
@OpsController('')
export class OpsMainController {
  constructor(
    private readonly read: OpsReadService,
    private readonly actions: OpsActionsService,
  ) {}

  @Get('dashboard')
  dashboard(): Promise<OpsDashboard> {
    return this.read.dashboard();
  }

  @Get('metrics')
  metrics(): Promise<OpsMetrics> {
    return this.read.metrics();
  }

  @Get('funnel')
  funnel(): Promise<OpsFunnel> {
    return this.read.funnel();
  }

  @Get('firms')
  firms(
    @Query(new ZodPipe(OpsFirmsQuery)) q: z.output<typeof OpsFirmsQuery>,
  ): Promise<OpsFirmsPage> {
    return this.read.firms(q);
  }

  @Get('firms/:id')
  firm(@Param('id', uuid) id: string): Promise<OpsFirmDetail> {
    return this.read.firm(id);
  }

  @Put('firms/:id/founding')
  async founding(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(OpsFoundingBody)) body: z.output<typeof OpsFoundingBody>,
    @Req() req: OpsRequest,
  ): Promise<OpsFirmDetail> {
    await this.actions.founding(id, body.on, body.reason, by(req));
    return this.read.firm(id);
  }

  @Post('firms/:id/extend-trial')
  @HttpCode(200)
  async extendTrial(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(OpsExtendTrialBody)) body: z.output<typeof OpsExtendTrialBody>,
    @Req() req: OpsRequest,
  ): Promise<OpsFirmDetail> {
    await this.actions.extendTrial(id, body.endsOn, body.reason, by(req));
    return this.read.firm(id);
  }

  @Post('firms/:id/resend')
  @HttpCode(200)
  resend(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(OpsResendBody)) body: z.output<typeof OpsResendBody>,
    @Req() req: OpsRequest,
  ): Promise<OpsResendResult> {
    return this.actions.resend(id, body.email, body.reason, by(req));
  }

  @Get('operations')
  operations(): Promise<OpsOperations> {
    return this.read.operations();
  }

  @Get('enquiries')
  enquiries(
    @Query(new ZodPipe(OpsEnquiriesQuery)) q: z.output<typeof OpsEnquiriesQuery>,
  ): Promise<OpsEnquiriesPage> {
    return this.read.enquiries(q);
  }

  @Put('enquiries/:id/handled')
  async handled(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(OpsEnquiryHandledBody)) body: OpsEnquiryHandledBody,
    @Req() req: OpsRequest,
  ): Promise<{ ok: true }> {
    await this.actions.enquiryHandled(id, body.handled, by(req));
    return { ok: true };
  }

  @Get('activity')
  activity(
    @Query(new ZodPipe(OpsAuditQuery)) q: z.output<typeof OpsAuditQuery>,
  ): Promise<OpsAuditPage> {
    return this.read.activity(q);
  }
}
