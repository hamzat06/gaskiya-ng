import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { CodesService } from './codes.service.js';
import { LimitsService } from './limits.service.js';
import { PasswordsService } from './passwords.service.js';
import { SessionsService } from './sessions.service.js';
import { TicketsService } from './tickets.service.js';
import { TwoStepService } from './two-step.service.js';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    CodesService,
    LimitsService,
    PasswordsService,
    SessionsService,
    TicketsService,
    TwoStepService,
  ],
  exports: [
    AuthService,
    SessionsService,
    LimitsService,
    PasswordsService,
    TwoStepService,
    CodesService,
  ],
})
export class AuthModule {}
