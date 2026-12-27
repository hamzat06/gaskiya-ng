import { Global, Module } from '@nestjs/common';
import { EmailService } from './email.service.js';
import { NotificationsController } from './notifications.controller.js';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [EmailService],
  exports: [EmailService],
})
export class NotificationsModule {}
