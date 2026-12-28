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
} from '@nestjs/common';
import { PushPreferencesBody, type PushStatus, PushSubscribeBody } from '@gaskiya/shared';
import type { z } from 'zod';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { PushDevicesService } from './push-devices.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

/** Push for the signed-in person, on this firm's address. Any role, every plan. */
@Controller('notifications/push')
export class PushController {
  constructor(private readonly devices: PushDevicesService) {}

  @Get()
  status(): Promise<PushStatus> {
    return this.devices.status();
  }

  @Post('subscribe')
  @HttpCode(200)
  subscribe(
    @Body(new ZodPipe(PushSubscribeBody)) body: z.output<typeof PushSubscribeBody>,
  ): Promise<PushStatus> {
    return this.devices.subscribe(body);
  }

  @Delete('devices/:id')
  remove(@Param('id', uuid) id: string): Promise<PushStatus> {
    return this.devices.remove(id);
  }

  @Put('preferences')
  preferences(
    @Body(new ZodPipe(PushPreferencesBody)) body: PushPreferencesBody,
  ): Promise<PushStatus> {
    return this.devices.setShowCaseNames(body.showCaseNames);
  }

  @Post('test')
  @HttpCode(200)
  test(): Promise<{ sent: number }> {
    return this.devices.test();
  }
}
