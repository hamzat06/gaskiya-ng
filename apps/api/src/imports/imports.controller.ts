import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  IMPORT_MAX_BYTES,
  ImportChoicesBody,
  type ImportPreviewResponse,
  type ImportsResponse,
  type ImportSummary,
} from '@gaskiya/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { UploadErrorInterceptor } from '../documents/upload-error.interceptor.js';
import type { UploadedFile as UploadedFileData } from '../documents/documents.service.js';
import { ImportSaveService } from './import-save.service.js';
import { importTooBig, ImportsService } from './imports.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function sendXlsx(res: Response, name: string, body: Buffer) {
  res
    .status(200)
    .set({
      'Content-Type': XLSX,
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    .send(body);
}

class ImportUploadErrorInterceptor extends UploadErrorInterceptor {
  protected override tooBig() {
    return importTooBig();
  }
}

/**
 * Excel import: Admins only (decided 29 Dec 2026). Uploading, choosing and confirming are writes,
 * so the subscription guard refuses them while the firm is read-only.
 */
@Controller('imports')
@Roles('ADMIN')
export class ImportsController {
  constructor(
    private readonly imports: ImportsService,
    private readonly save: ImportSaveService,
  ) {}

  @Get('template')
  async template(@Res() res: Response): Promise<void> {
    sendXlsx(res, 'gaskiya-import-template.xlsx', await this.imports.template());
  }

  @Get()
  list(): Promise<ImportsResponse> {
    return this.imports.list();
  }

  @Post()
  @UseInterceptors(
    ImportUploadErrorInterceptor,
    FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_BYTES + 1, files: 1, fields: 2 } }),
  )
  upload(@UploadedFile() file: UploadedFileData | undefined): Promise<ImportSummary> {
    return this.imports.upload(file);
  }

  @Get(':id')
  get(@Param('id', uuid) id: string): Promise<ImportSummary> {
    return this.imports.get(id);
  }

  @Get(':id/preview')
  preview(@Param('id', uuid) id: string): Promise<ImportPreviewResponse> {
    return this.imports.preview(id);
  }

  @Put(':id/choices')
  async choices(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ImportChoicesBody)) body: z.output<typeof ImportChoicesBody>,
  ): Promise<{ choices: Record<string, string> }> {
    return { choices: await this.imports.setChoices(id, body.choices) };
  }

  @Post(':id/cancel')
  cancel(@Param('id', uuid) id: string): Promise<ImportSummary> {
    return this.imports.cancel(id);
  }

  /** Saves in the background (progress on GET /imports/:id). */
  @Post(':id/confirm')
  confirm(@Param('id', uuid) id: string): Promise<ImportSummary> {
    return this.save.confirm(id);
  }

  /** For 7 days after it finished: its cases and clients go to Trash. */
  @Post(':id/undo')
  undo(@Param('id', uuid) id: string): Promise<ImportSummary> {
    return this.save.undo(id);
  }

  @Get(':id/problems')
  async problems(@Param('id', uuid) id: string, @Res() res: Response): Promise<void> {
    sendXlsx(res, 'gaskiya-import-problem-rows.xlsx', await this.imports.problems(id));
  }
}
