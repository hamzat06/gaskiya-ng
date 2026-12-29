import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { InvitesModule } from '../invites/invites.module.js';
import { MetricsModule } from '../metrics/metrics.module.js';
import { OpsActionsService } from './ops-actions.service.js';
import { OpsAuthController } from './ops-auth.controller.js';
import { OpsAuthService } from './ops-auth.service.js';
import { OpsGuard } from './ops-guard.js';
import { OpsMainController } from './ops.controller.js';
import { OpsReadService } from './ops-read.service.js';

/**
 * The operator console API under /ops (decided 28 Dec 2026). Loaded only when OPS_ENABLED=true
 * (app.module.ts), so the public API has no /ops routes at all.
 */
@Module({
  imports: [AuthModule, BillingModule, InvitesModule, MetricsModule],
  controllers: [OpsAuthController, OpsMainController],
  providers: [OpsGuard, OpsAuthService, OpsReadService, OpsActionsService],
})
export class OpsModule {}
