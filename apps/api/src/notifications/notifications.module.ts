import { Global, Module } from '@nestjs/common';
import { EmailService } from './email.service.js';
import { EmailUsageService } from './email-usage.service.js';
import { NotificationLogService } from './notification-log.service.js';
import { NotificationSettingsService } from './notification-settings.service.js';
import { NotificationsController } from './notifications.controller.js';
import { PushController } from './push.controller.js';
import { PushDevicesService } from './push-devices.service.js';
import { PushService } from './push.service.js';
import { SmsService } from './sms.service.js';
import { TermiiClient } from './termii.client.js';
import { WhatsAppService } from './whatsapp.service.js';

@Global()
@Module({
  controllers: [NotificationsController, PushController],
  providers: [
    NotificationLogService,
    EmailService,
    EmailUsageService,
    TermiiClient,
    SmsService,
    WhatsAppService,
    NotificationSettingsService,
    PushService,
    PushDevicesService,
  ],
  exports: [EmailService, EmailUsageService, SmsService, WhatsAppService, PushService],
})
export class NotificationsModule {}
