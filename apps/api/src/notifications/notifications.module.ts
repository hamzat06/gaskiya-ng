import { Global, Module } from '@nestjs/common';
import { EmailService } from './email.service.js';
import { NotificationLogService } from './notification-log.service.js';
import { NotificationSettingsService } from './notification-settings.service.js';
import { NotificationsController } from './notifications.controller.js';
import { SmsService } from './sms.service.js';
import { TermiiClient } from './termii.client.js';
import { WhatsAppService } from './whatsapp.service.js';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationLogService,
    EmailService,
    TermiiClient,
    SmsService,
    WhatsAppService,
    NotificationSettingsService,
  ],
  exports: [EmailService, SmsService, WhatsAppService],
})
export class NotificationsModule {}
