import { Module } from '@nestjs/common';
import { MembersController } from './members.controller.js';
import { MembersService } from './members.service.js';
import { SeatsService } from './seats.service.js';

@Module({
  controllers: [MembersController],
  providers: [MembersService, SeatsService],
  exports: [MembersService, SeatsService],
})
export class MembershipsModule {}
