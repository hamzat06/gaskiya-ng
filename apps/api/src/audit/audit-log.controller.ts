import { Controller, Get, Query } from '@nestjs/common';
import { AuditQuery, type AuditPeopleResponse, type AuditResponse } from '@gaskiya/shared';
import type { z } from 'zod';
import { Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { AuditLogService } from './audit-log.service.js';

/**
 * The firm's audit log, for Admins (SPEC "Audit log"). Read only: there is no route that edits
 * or deletes an entry. Reads stay open when the firm is read-only (trial or plan ended).
 */
@Controller('audit')
@Roles('ADMIN')
export class AuditLogController {
  constructor(private readonly audit: AuditLogService) {}

  @Get()
  list(@Query(new ZodPipe(AuditQuery)) q: z.output<typeof AuditQuery>): Promise<AuditResponse> {
    return this.audit.list(q);
  }

  @Get('people')
  people(): Promise<AuditPeopleResponse> {
    return this.audit.people();
  }
}
