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
  AddJudgeBody,
  type CaseCounts,
  type CaseDetail,
  CasesQuery,
  type CasesResponse,
  type CourtsResponse,
  CreateCaseBody,
  type JudgeInfo,
  type JudgesResponse,
  SetAssigneesBody,
  type TrashDeleteResult,
  type TrashResponse,
  UpdateCaseBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { CasesService } from './cases.service.js';
import { CourtsService } from './courts.service.js';
import { TrashService } from './trash.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

/** SPEC roles: everyone creates and edits; Admins and Lawyers assign; only Admins trash. */
@Controller('cases')
export class CasesController {
  constructor(private readonly cases: CasesService) {}

  @Get()
  list(@Query(new ZodPipe(CasesQuery)) query: z.output<typeof CasesQuery>): Promise<CasesResponse> {
    return this.cases.list(query);
  }

  @Post()
  create(
    @Body(new ZodPipe(CreateCaseBody)) body: z.output<typeof CreateCaseBody>,
  ): Promise<CaseDetail> {
    return this.cases.create(body);
  }

  /** Before ':id', which would take "counts" for an id. */
  @Get('counts')
  counts(): Promise<CaseCounts> {
    return this.cases.counts();
  }

  @Get(':id')
  get(@Param('id', uuid) id: string): Promise<CaseDetail> {
    return this.cases.get(id);
  }

  @Put(':id')
  update(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(UpdateCaseBody)) body: z.output<typeof UpdateCaseBody>,
  ): Promise<CaseDetail> {
    return this.cases.update(id, body);
  }

  @Put(':id/assignees')
  @Roles('ADMIN', 'LAWYER')
  @HttpCode(204)
  setAssignees(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SetAssigneesBody)) body: z.output<typeof SetAssigneesBody>,
  ): Promise<void> {
    return this.cases.setAssignees(id, body.membershipIds);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @HttpCode(204)
  trash(@Param('id', uuid) id: string): Promise<void> {
    return this.cases.trash(id);
  }
}

/** Court list and judges, for the case form. Any role. */
@Controller('courts')
export class CourtsController {
  constructor(private readonly courts: CourtsService) {}

  @Get()
  list(): Promise<CourtsResponse> {
    return this.courts.courts();
  }

  @Get(':id/judges')
  judges(@Param('id', uuid) id: string): Promise<JudgesResponse> {
    return this.courts.judges(id);
  }

  @Post(':id/judges')
  addJudge(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(AddJudgeBody)) body: z.output<typeof AddJudgeBody>,
  ): Promise<JudgeInfo> {
    return this.courts.add(id, body.name);
  }
}

@Controller('trash')
@Roles('ADMIN')
export class TrashController {
  constructor(private readonly trash: TrashService) {}

  @Get()
  list(): Promise<TrashResponse> {
    return this.trash.list();
  }

  @Post('clients/:id/restore')
  @HttpCode(204)
  restoreClient(@Param('id', uuid) id: string): Promise<void> {
    return this.trash.restoreClient(id);
  }

  @Post('cases/:id/restore')
  @HttpCode(204)
  restoreCase(@Param('id', uuid) id: string): Promise<void> {
    return this.trash.restoreCase(id);
  }

  @Post('documents/:id/restore')
  @HttpCode(204)
  restoreDocument(@Param('id', uuid) id: string): Promise<void> {
    return this.trash.restoreDocument(id);
  }

  @Post('invoices/:id/restore')
  @HttpCode(204)
  restoreInvoice(@Param('id', uuid) id: string): Promise<void> {
    return this.trash.restoreInvoice(id);
  }

  /** "Empty Trash": every document in Trash, for good. Cases, clients and invoices stay. */
  @Delete('documents')
  emptyDocuments(): Promise<TrashDeleteResult> {
    return this.trash.emptyDocuments();
  }

  /** "Delete forever": one document in Trash, now. */
  @Delete('documents/:id')
  deleteDocument(@Param('id', uuid) id: string): Promise<TrashDeleteResult> {
    return this.trash.deleteDocument(id);
  }
}
