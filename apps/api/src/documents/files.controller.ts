import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../common/auth/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { sendStored } from '../storage/send-stored.js';
import { firmOfKey, StorageService } from '../storage/storage.service.js';
import { readFileToken } from './file-links.js';

const EXPIRED =
  'This link has expired or is not valid. Links work for 5 minutes: go back to Gaskiya and open the document again.';

/**
 * Opens a signed download link. No login: the link itself is the permission, and it was only
 * made after membership and case access were checked. It stops working after 5 minutes, or at
 * once if the document or its case goes to trash.
 */
@Controller('files')
export class FilesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Public()
  @Get(':token')
  async open(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const found = readFileToken(token);
    // An export's token names an export, never a document.
    const link = found && !found.k ? found : null;
    // Unscoped on purpose: there is no signed-in firm here. The token names the firm, and the row
    // must belong to it.
    const doc = link
      ? await this.prisma.unscoped.document.findFirst({
          where: {
            id: link.d,
            firmId: link.f,
            deletedAt: null,
            case: { deletedAt: null },
            // Never a file still being scanned or found infected.
            scanStatus: { in: ['CLEAN', 'NOT_SCANNED'] },
          },
          select: { storageKey: true, fileName: true, mimeType: true },
        })
      : null;
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // The file must be the linked firm's too, not only the row (belt and braces).
    if (!link || !doc || firmOfKey(doc.storageKey) !== link.f) {
      res.status(404).type('text/plain; charset=utf-8').send(EXPIRED);
      return;
    }
    const file = await this.storage.getStream(doc.storageKey);
    // Opened files can't run scripts or reach anything, even if a file were crafted to try.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    );
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader(
      'Content-Disposition',
      disposition(link.x === 'inline' ? 'inline' : 'attachment', doc.fileName),
    );
    await sendStored(res, file);
  }
}

/** RFC 6266: an ASCII fallback plus the real (UTF-8) name. */
function disposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
