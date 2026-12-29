import { Controller, Get, Query, Res } from '@nestjs/common';
import {
  type AnalyticsAccess,
  AnalyticsQuery,
  type CasesAnalytics,
  type HearingsAnalytics,
  type MoneyAnalytics,
  type WorkloadAnalytics,
} from '@gaskiya/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { auditFirm } from '../audit/audit.js';
import { RequiresFeature, Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { analyticsWorkbook } from './analytics-workbook.js';
import { AnalyticsService } from './analytics.service.js';

type Query = z.output<typeof AnalyticsQuery>;
const range = new ZodPipe(AnalyticsQuery);

/**
 * Analytics (Pro plan and the trial). Cases, Hearings and Workload: Admins. Money: Admins and
 * Staff with Billing access (checked in the service). Lawyers and other Staff: none.
 */
@Controller('analytics')
@RequiresFeature('ANALYTICS')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('access')
  async access(): Promise<AnalyticsAccess> {
    return { sections: await this.analytics.sections() };
  }

  @Get('cases')
  @Roles('ADMIN')
  cases(@Query(range) q: Query): Promise<CasesAnalytics> {
    return this.analytics.cases(q);
  }

  @Get('hearings')
  @Roles('ADMIN')
  hearings(@Query(range) q: Query): Promise<HearingsAnalytics> {
    return this.analytics.hearings(q);
  }

  @Get('workload')
  @Roles('ADMIN')
  workload(): Promise<WorkloadAnalytics> {
    return this.analytics.workload();
  }

  @Get('money')
  money(@Query(range) q: Query): Promise<MoneyAnalytics> {
    return this.analytics.money(q);
  }

  /** The figures behind the charts as an Excel workbook: only the sections this person sees. */
  @Get('export')
  async export(@Query(range) q: Query, @Res() res: Response): Promise<void> {
    const sections = await this.analytics.sections();
    const { period, previous } = this.analytics.period(q);
    const [cases, hearings, workload, money] = await Promise.all([
      sections.includes('CASES') ? this.analytics.cases(q) : undefined,
      sections.includes('HEARINGS') ? this.analytics.hearings(q) : undefined,
      sections.includes('WORKLOAD') ? this.analytics.workload() : undefined,
      sections.includes('MONEY') ? this.analytics.money(q) : undefined,
    ]);
    const file = await analyticsWorkbook({ period, previous, cases, hearings, workload, money });
    await auditFirm(this.prisma.db, {
      action: 'export.analytics_downloaded',
      entity: 'analytics',
      changes: { from: period.from, to: period.to, sections },
    });
    res
      .set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="gaskiya-analytics-${period.from}-to-${period.to}.xlsx"`,
        'Cache-Control': 'no-store',
      })
      .send(file);
  }
}
