import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CaseLinksController, CaseLinksPublicController } from './case-links.controller.js';
import { CaseLinksPublicService } from './case-links-public.service.js';
import { CaseLinksService } from './case-links.service.js';

/** Case update links for clients (SPEC "Case update link", 28 Dec 2026). */
@Module({
  imports: [AuthModule],
  controllers: [CaseLinksController, CaseLinksPublicController],
  providers: [CaseLinksService, CaseLinksPublicService],
})
export class CaseLinksModule {}
