import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  type AuthResult,
  BillingAccessBody,
  ChangeRoleBody,
  type DirectoryResponse,
  type MembersResponse,
  type RemovalPreview,
  RemoveMemberBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { RequiresFeature, Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { TwoStepService } from '../auth/two-step.service.js';
import { MembersService } from './members.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

@Controller('members')
export class MembersController {
  constructor(
    private readonly members: MembersService,
    private readonly twoStep: TwoStepService,
  ) {}

  /** Decision A (27 Dec): an Admin resets a member's two-step login; the member is emailed. */
  @Post(':id/reset-two-step')
  @Roles('ADMIN')
  @HttpCode(204)
  resetTwoStep(@Param('id', uuid) id: string): Promise<void> {
    return this.twoStep.adminReset(id);
  }

  @Get()
  @Roles('ADMIN')
  list(): Promise<MembersResponse> {
    return this.members.list();
  }

  /** Any role: colleagues' names for case assignment pickers and filters. */
  @Get('directory')
  directory(): Promise<DirectoryResponse> {
    return this.members.directory();
  }

  /** Any member may leave (unless they are the last Admin). */
  @Post('leave')
  @HttpCode(200)
  leave(): Promise<AuthResult> {
    return this.members.leave();
  }

  @Patch(':id/role')
  @Roles('ADMIN')
  @RequiresFeature('TEAM')
  @HttpCode(204)
  changeRole(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ChangeRoleBody)) body: z.output<typeof ChangeRoleBody>,
  ): Promise<void> {
    return this.members.changeRole(id, body.role);
  }

  @Put(':id/billing-access')
  @Roles('ADMIN')
  @RequiresFeature('TEAM')
  @HttpCode(204)
  billingAccess(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(BillingAccessBody)) body: z.output<typeof BillingAccessBody>,
  ): Promise<void> {
    return this.members.setBillingAccess(id, body.on);
  }

  @Get(':id/removal')
  @Roles('ADMIN')
  removal(@Param('id', uuid) id: string): Promise<RemovalPreview> {
    return this.members.removalPreview(id);
  }

  @Post(':id/remove')
  @Roles('ADMIN')
  @HttpCode(204)
  remove(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(RemoveMemberBody)) body: z.output<typeof RemoveMemberBody>,
  ): Promise<void> {
    return this.members.remove(id, body.reassignments);
  }

  @Post(':id/reactivate')
  @Roles('ADMIN')
  @HttpCode(204)
  reactivate(@Param('id', uuid) id: string): Promise<void> {
    return this.members.reactivate(id);
  }
}
