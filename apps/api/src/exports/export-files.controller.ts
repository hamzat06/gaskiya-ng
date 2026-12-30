import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../common/auth/decorators.js';
import { readFileToken } from '../documents/file-links.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { sendStored } from '../storage/send-stored.js';
import { firmOfKey, StorageService } from '../storage/storage.service.js';

const EXPIRED =
  'This link has expired or is not valid. Links work for 5 minutes, and exports are kept for 24 hours: go back to Gaskiya and download it again.';

/**
 * Downloads an export through its signed link. No login: the link is the permission, made only
 * for the person who asked for the export, and it works for 5 minutes.
 */
@Controller('export-files')
export class ExportFilesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Public()
  @Get(':token')
  async open(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const link = readFileToken(token);
    // Unscoped on purpose: no signed-in firm here. The token names the firm; the row must match.
    const row =
      link?.k === 'export'
        ? await this.prisma.unscoped.dataExport.findFirst({
            where: {
              id: link.d,
              firmId: link.f,
              status: 'READY',
              fileKey: { not: null },
              expiresAt: { gt: new Date() },
            },
            select: { fileKey: true, fileName: true },
          })
        : null;
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // The file must be the linked firm's too, not only the row (belt and braces).
    if (!row?.fileKey || firmOfKey(row.fileKey) !== link?.f) {
      res.status(404).type('text/plain; charset=utf-8').send(EXPIRED);
      return;
    }
    const file = await this.storage.getStream(row.fileKey);
    const ascii = row.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(row.fileName)}`,
    );
    await sendStored(res, file);
  }
}
