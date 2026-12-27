import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  InspectorListQuery,
  type InspectorListResponse,
  type InspectorEntry,
} from '@gaskiya/shared';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../common/auth/decorators.js';
import { devMailbox, type DevMail } from './dev-mailbox.js';
import { InspectorAccessGuard } from './inspector-access.guard.js';
import { INSPECTOR_HTML, INSPECTOR_JS } from './inspector.page.js';
import { InspectorService } from './inspector.service.js';

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

/** Not a firm feature: skips the login guards and uses its own access guard. */
@Controller('inspector')
@Public()
@SkipThrottle()
@UseGuards(InspectorAccessGuard)
export class InspectorController {
  constructor(private readonly inspector: InspectorService) {}

  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Content-Security-Policy', CSP)
  @Header('Cache-Control', 'no-store')
  @Header('X-Frame-Options', 'DENY')
  @Header('Referrer-Policy', 'no-referrer')
  page(): string {
    return INSPECTOR_HTML;
  }

  @Get('app.js')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  script(): string {
    return INSPECTOR_JS;
  }

  @Get('api/entries')
  @Header('Cache-Control', 'no-store')
  list(@Query() query: unknown): Promise<InspectorListResponse> {
    const parsed = InspectorListQuery.safeParse(query);
    if (!parsed.success) throw new BadRequestException('Invalid filter');
    return this.inspector.list(parsed.data);
  }

  @Get('api/entries/:id')
  @Header('Cache-Control', 'no-store')
  async get(@Param('id') id: string): Promise<InspectorEntry> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException();
    const entry = await this.inspector.get(id);
    if (!entry) throw new NotFoundException();
    return entry;
  }

  /** Mail tab: local development only (see dev-mailbox.ts). Elsewhere it is empty and off. */
  @Get('api/mail')
  @Header('Cache-Control', 'no-store')
  mail(): { enabled: boolean; messages: DevMail[] } {
    return { enabled: devMailbox.enabled, messages: devMailbox.list() };
  }

  @Delete('api/mail')
  @HttpCode(204)
  clearMail(): void {
    devMailbox.clear();
  }

  @Delete('api/entries')
  @HttpCode(204)
  async clear(): Promise<void> {
    await this.inspector.clear();
  }
}
