import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import {
  type CaseDocument,
  type CaseDocumentsResponse,
  DocumentLinkQuery,
  type DocumentLinkResponse,
  MAX_UPLOAD_BYTES,
  type StorageUsage,
  UpdateDocumentBody,
  UploadDocumentFields,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { DocumentsService, type UploadedFile as File } from './documents.service.js';
import { UploadErrorInterceptor, uploadTmpDir } from './upload-error.interceptor.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

/** SPEC roles: everyone uploads and downloads on cases they can see; only Admins trash. */
@Controller()
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get('cases/:id/documents')
  list(@Param('id', uuid) caseId: string): Promise<CaseDocumentsResponse> {
    return this.documents.list(caseId);
  }

  @Post('cases/:id/documents')
  @UseInterceptors(
    UploadErrorInterceptor,
    // One file (50 MB at most; one byte over is enough to refuse), written to a temporary file
    // as it arrives and streamed on to storage: never held in memory (decided 30 Dec 2026). The
    // temporary file is removed when the request ends (UploadErrorInterceptor).
    FileInterceptor('file', {
      storage: diskStorage({ destination: uploadTmpDir() }),
      limits: { fileSize: MAX_UPLOAD_BYTES + 1, files: 1, fields: 5 },
    }),
  )
  upload(
    @Param('id', uuid) caseId: string,
    @Body(new ZodPipe(UploadDocumentFields)) body: z.output<typeof UploadDocumentFields>,
    @UploadedFile() file: File | undefined,
  ): Promise<CaseDocument> {
    return this.documents.upload(caseId, body.docType, file);
  }

  @Get('documents/:id/link')
  link(
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(DocumentLinkQuery)) query: z.output<typeof DocumentLinkQuery>,
  ): Promise<DocumentLinkResponse> {
    return this.documents.link(id, query.disposition);
  }

  @Patch('documents/:id')
  update(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(UpdateDocumentBody)) body: z.output<typeof UpdateDocumentBody>,
  ): Promise<CaseDocument> {
    return this.documents.update(id, body);
  }

  @Delete('documents/:id')
  @Roles('ADMIN')
  @HttpCode(204)
  trash(@Param('id', uuid) id: string): Promise<void> {
    return this.documents.trash(id);
  }

  /** Settings → Storage. */
  @Get('storage')
  @Roles('ADMIN')
  usage(): Promise<StorageUsage> {
    return this.documents.usage();
  }
}
