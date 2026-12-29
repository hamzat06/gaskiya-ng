import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { BuyPackBody, type StoragePackItem, type StoragePacksResponse } from '@gaskiya/shared';
import type { z } from 'zod';
import { AllowWhenExpired, Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { StoragePacksService } from './storage-packs.service.js';

/**
 * Settings → Storage packs (SPEC "Storage packs"): Admins only, like the plan. The list shows while
 * expired (a paid pack still counts); buying is refused then by the service, in words.
 */
@Controller('billing/packs')
@Roles('ADMIN')
@AllowWhenExpired()
export class StoragePacksController {
  constructor(private readonly packs: StoragePacksService) {}

  @Get()
  list(): Promise<StoragePacksResponse> {
    return this.packs.list();
  }

  @Post()
  @HttpCode(200)
  buy(
    @Body(new ZodPipe(BuyPackBody)) body: z.output<typeof BuyPackBody>,
  ): Promise<StoragePackItem> {
    return this.packs.buy(body.size, body.interval);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 })) id: string,
  ): Promise<StoragePackItem> {
    return this.packs.cancel(id);
  }
}
