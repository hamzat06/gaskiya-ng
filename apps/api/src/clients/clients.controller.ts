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
  Query,
} from '@nestjs/common';
import { ClientBody, type ClientDetail, ClientsQuery, type ClientsResponse } from '@gaskiya/shared';
import type { z } from 'zod';
import { Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { ClientsService } from './clients.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

/** Every role may create, view and edit clients; only Admins move them to trash (SPEC roles). */
@Controller('clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  list(
    @Query(new ZodPipe(ClientsQuery)) query: z.output<typeof ClientsQuery>,
  ): Promise<ClientsResponse> {
    return this.clients.list(query);
  }

  @Post()
  create(@Body(new ZodPipe(ClientBody)) body: z.output<typeof ClientBody>): Promise<ClientDetail> {
    return this.clients.create(body);
  }

  @Get(':id')
  get(@Param('id', uuid) id: string): Promise<ClientDetail> {
    return this.clients.get(id);
  }

  @Put(':id')
  update(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ClientBody)) body: z.output<typeof ClientBody>,
  ): Promise<ClientDetail> {
    return this.clients.update(id, body);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @HttpCode(204)
  trash(@Param('id', uuid) id: string): Promise<void> {
    return this.clients.trash(id);
  }
}
