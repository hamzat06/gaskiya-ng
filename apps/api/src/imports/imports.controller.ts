import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../common/auth/decorators.js';
import { ImportsService } from './imports.service.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Excel import: Admins only (decided 29 Dec 2026). Writes are refused while read-only (subscription guard). */
@Controller('imports')
@Roles('ADMIN')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get('template')
  async template(@Res() res: Response): Promise<void> {
    const body = await this.imports.template();
    res
      .status(200)
      .set({
        'Content-Type': XLSX,
        'Content-Disposition': 'attachment; filename="gaskiya-import-template.xlsx"',
        'Cache-Control': 'private, no-store',
      })
      .send(body);
  }
}
