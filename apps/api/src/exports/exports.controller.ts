import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import {
  type ExportAccess,
  type ExportLinkResponse,
  ExportRequest,
  ExportSettingsBody,
  type ExportsResponse,
  type ExportSummary,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { AllowWhenExpired, Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { ExportsService } from './exports.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

/**
 * Excel exports. Every role, limited to what they can see; read-only firms can export (decided
 * 29 Dec 2026), so starting one is allowed while the subscription has ended.
 */
@Controller('exports')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Get('access')
  access(): Promise<ExportAccess> {
    return this.exports.access();
  }

  @Put('settings')
  @Roles('ADMIN')
  settings(
    @Body(new ZodPipe(ExportSettingsBody)) body: z.output<typeof ExportSettingsBody>,
  ): Promise<ExportAccess> {
    return this.exports.setLawyersExportClients(body.lawyersExportClients);
  }

  @Get()
  list(): Promise<ExportsResponse> {
    return this.exports.list();
  }

  @Post()
  @AllowWhenExpired()
  request(
    @Body(new ZodPipe(ExportRequest)) body: z.output<typeof ExportRequest>,
  ): Promise<ExportSummary> {
    return this.exports.request(body);
  }

  @Get(':id')
  get(@Param('id', uuid) id: string): Promise<ExportSummary> {
    return this.exports.get(id);
  }

  /** A GET that writes an audit entry, so it is a POST: links are made on purpose, not prefetched. */
  @Post(':id/link')
  @AllowWhenExpired()
  link(@Param('id', uuid) id: string): Promise<ExportLinkResponse> {
    return this.exports.link(id);
  }
}
