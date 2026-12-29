import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  type HearingCounts,
  CancelHearingBody,
  type ClientUpdateStatus,
  type TellClientResponse,
  type CaseHearingsResponse,
  type Hearing,
  HearingBody,
  HearingsCalendarQuery,
  type HearingsCalendarResponse,
  HearingsQuery,
  type HearingsResponse,
  OutcomeBody,
  type OutcomeResponse,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { ClientUpdatesService } from './client-updates.service.js';
import { HearingsService } from './hearings.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

/** SPEC roles: every role records hearings and outcomes on cases they can see. */
@Controller()
export class HearingsController {
  constructor(
    private readonly hearings: HearingsService,
    private readonly clientUpdates: ClientUpdatesService,
  ) {}

  /** Whether "Tell the client" can be ticked on this case's hearing forms, and why not. */
  @Get('cases/:id/client-update')
  clientUpdateStatus(@Param('id', uuid) caseId: string): Promise<ClientUpdateStatus> {
    return this.clientUpdates.status(caseId);
  }

  /** Sends the client the fixed update about this upcoming hearing (once per date). */
  @Post('hearings/:id/tell-client')
  @HttpCode(202)
  tellClient(@Param('id', uuid) id: string): Promise<TellClientResponse> {
    return this.clientUpdates.tell(id);
  }

  @Get('hearings')
  list(
    @Query(new ZodPipe(HearingsQuery)) query: z.output<typeof HearingsQuery>,
  ): Promise<HearingsResponse> {
    return this.hearings.list(query);
  }

  @Get('hearings/counts')
  counts(): Promise<HearingCounts> {
    return this.hearings.counts();
  }

  @Get('hearings/calendar')
  calendar(
    @Query(new ZodPipe(HearingsCalendarQuery)) query: z.output<typeof HearingsCalendarQuery>,
  ): Promise<HearingsCalendarResponse> {
    return this.hearings.calendar(query);
  }

  @Get('cases/:id/hearings')
  forCase(@Param('id', uuid) caseId: string): Promise<CaseHearingsResponse> {
    return this.hearings.forCase(caseId);
  }

  @Post('cases/:id/hearings')
  create(
    @Param('id', uuid) caseId: string,
    @Body(new ZodPipe(HearingBody)) body: z.output<typeof HearingBody>,
  ): Promise<Hearing> {
    return this.hearings.create(caseId, body);
  }

  @Put('hearings/:id')
  update(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(HearingBody)) body: z.output<typeof HearingBody>,
  ): Promise<Hearing> {
    return this.hearings.update(id, body);
  }

  @Post('hearings/:id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CancelHearingBody)) body: z.output<typeof CancelHearingBody>,
  ): Promise<Hearing> {
    return this.hearings.cancel(id, body);
  }

  @Delete('hearings/:id')
  @HttpCode(204)
  remove(@Param('id', uuid) id: string): Promise<void> {
    return this.hearings.remove(id);
  }

  @Post('hearings/:id/outcome')
  @HttpCode(200)
  record(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(OutcomeBody)) body: z.output<typeof OutcomeBody>,
  ): Promise<OutcomeResponse> {
    return this.hearings.recordOutcome(id, body);
  }

  @Put('hearings/:id/outcome')
  correct(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(OutcomeBody)) body: z.output<typeof OutcomeBody>,
  ): Promise<OutcomeResponse> {
    return this.hearings.correctOutcome(id, body);
  }
}
