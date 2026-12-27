import { Injectable } from '@nestjs/common';
import { env } from '../config/env.js';
import { NotificationLogService } from './notification-log.service.js';
import { PhoneChannelService, type SendPhone } from './phone-channel.js';
import { TermiiClient } from './termii.client.js';

/** The only way the API sends SMS. See PhoneChannelService for drivers and availability. */
@Injectable()
export class SmsService extends PhoneChannelService {
  protected readonly channel = 'SMS' as const;
  protected get driver() {
    return env().SMS_DRIVER;
  }

  constructor(
    log: NotificationLogService,
    private readonly termii: TermiiClient,
  ) {
    super(log);
  }

  protected deliver({ to, message }: SendPhone): Promise<string | null> {
    return this.termii.sendSms(to, message.text);
  }
}
