import { Module } from '@nestjs/common';
import { FirmsController } from './firms.controller.js';

@Module({ controllers: [FirmsController] })
export class FirmsModule {}
