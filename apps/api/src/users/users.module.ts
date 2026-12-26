import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { MembershipsModule } from '../memberships/memberships.module.js';
import { AccountService } from './account.service.js';
import { UsersController } from './users.controller.js';

@Module({
  imports: [AuthModule, MembershipsModule],
  controllers: [UsersController],
  providers: [AccountService],
})
export class UsersModule {}
