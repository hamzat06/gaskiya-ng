import { Module } from '@nestjs/common';
import { FirmSettingsService } from './firm-settings.service.js';
import { FirmsController } from './firms.controller.js';

@Module({ controllers: [FirmsController], providers: [FirmSettingsService] })
export class FirmsModule {}
