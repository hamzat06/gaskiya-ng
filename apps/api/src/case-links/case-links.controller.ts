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
import {
  CaseLinkCodeBody,
  type CaseLinkCodeSent,
  CaseLinkOnBody,
  type CaseLinkStatus,
  CaseLinkTitleBody,
  type CaseLinkView,
  CaseLinkViewBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import {
  AllowWhenExpired,
  AuthRateLimit,
  Public,
  RequiresFeature,
  Roles,
} from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { CaseLinksPublicService } from './case-links-public.service.js';
import { CaseLinksService } from './case-links.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

/**
 * The firm's side of a case's client link. Everyone who can see the case sees its status; Lawyers
 * on the case and Admins change it. Turning it on, renewing and new links need the Firm plan.
 */
@Controller('cases/:id/link')
export class CaseLinksController {
  constructor(private readonly links: CaseLinksService) {}

  @Get()
  status(@Param('id', uuid) id: string): Promise<CaseLinkStatus> {
    return this.links.status(id);
  }

  @Post()
  @Roles('ADMIN', 'LAWYER')
  @RequiresFeature('CLIENT_LINKS')
  @HttpCode(200)
  turnOn(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CaseLinkOnBody)) body: z.output<typeof CaseLinkOnBody>,
  ): Promise<CaseLinkStatus> {
    return this.links.turnOn(id, body);
  }

  @Put('title')
  @Roles('ADMIN', 'LAWYER')
  title(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CaseLinkTitleBody)) body: z.output<typeof CaseLinkTitleBody>,
  ): Promise<CaseLinkStatus> {
    return this.links.setTitle(id, body);
  }

  @Post('new')
  @Roles('ADMIN', 'LAWYER')
  @RequiresFeature('CLIENT_LINKS')
  @HttpCode(200)
  newLink(@Param('id', uuid) id: string): Promise<CaseLinkStatus> {
    return this.links.newLink(id);
  }

  @Post('send')
  @Roles('ADMIN', 'LAWYER')
  @RequiresFeature('CLIENT_LINKS')
  @HttpCode(200)
  send(@Param('id', uuid) id: string): Promise<CaseLinkStatus> {
    return this.links.send(id);
  }

  @Post('renew')
  @Roles('ADMIN', 'LAWYER')
  @RequiresFeature('CLIENT_LINKS')
  @HttpCode(200)
  renew(@Param('id', uuid) id: string): Promise<CaseLinkStatus> {
    return this.links.renew(id);
  }

  /** Turning it off is always allowed, even read-only after the subscription ends. */
  @Delete()
  @Roles('ADMIN', 'LAWYER')
  @AllowWhenExpired()
  @HttpCode(200)
  turnOff(@Param('id', uuid) id: string): Promise<CaseLinkStatus> {
    return this.links.turnOff(id);
  }
}

/** The client's page: no account, no firm. Counted per internet address like sign-in. */
@Controller('case-link')
export class CaseLinksPublicController {
  constructor(private readonly links: CaseLinksPublicService) {}

  @Post('code')
  @Public()
  @AuthRateLimit()
  @HttpCode(200)
  code(
    @Body(new ZodPipe(CaseLinkCodeBody)) body: z.output<typeof CaseLinkCodeBody>,
  ): Promise<CaseLinkCodeSent> {
    return this.links.sendCode(body.token);
  }

  @Post('view')
  @Public()
  @AuthRateLimit()
  @HttpCode(200)
  view(
    @Body(new ZodPipe(CaseLinkViewBody)) body: z.output<typeof CaseLinkViewBody>,
  ): Promise<CaseLinkView> {
    return this.links.view(body);
  }
}
