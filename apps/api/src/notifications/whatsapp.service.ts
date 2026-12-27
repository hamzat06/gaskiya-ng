import { Injectable } from '@nestjs/common';
import { env } from '../config/env.js';
import { NotificationLogService } from './notification-log.service.js';
import { PhoneChannelService, type SendPhone, SkipSend } from './phone-channel.js';
import { TermiiClient } from './termii.client.js';

/**
 * The only way the API sends WhatsApp. Business-initiated WhatsApp needs a template approved by
 * Meta, so each message names its template-ID env var; a message whose template isn't set yet is
 * SKIPPED (logged, no error).
 */
@Injectable()
export class WhatsAppService extends PhoneChannelService {
  protected readonly channel = 'WHATSAPP' as const;
  protected get driver() {
    return env().WHATSAPP_DRIVER;
  }

  constructor(
    log: NotificationLogService,
    private readonly termii: TermiiClient,
  ) {
    super(log);
  }

  protected deliver({ to, message }: SendPhone): Promise<string | null> {
    const templateId = env()[message.whatsapp.templateEnv];
    if (!templateId) {
      return Promise.reject(new SkipSend(`${message.whatsapp.templateEnv} not set`));
    }
    return this.termii.sendWhatsAppTemplate(to, templateId, message.whatsapp.data);
  }
}
