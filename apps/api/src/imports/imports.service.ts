import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { buildTemplate } from './template.js';

/** Excel import (SPEC "Excel import and export"). Admins only; see the controller. */
@Injectable()
export class ImportsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The template, with this firm's members and Gaskiya's court list in its dropdowns. */
  async template(): Promise<Buffer> {
    const db = this.prisma.db;
    const [firm, courts, members] = await Promise.all([
      db.firm.findFirstOrThrow({ select: { name: true } }),
      db.court.findMany({ select: { courtType: true, state: true, division: true, name: true } }),
      db.membership.findMany({
        where: { status: 'ACTIVE', user: { status: 'ACTIVE' } },
        select: { user: { select: { fullName: true } } },
      }),
    ]);
    return buildTemplate({
      firmName: firm.name,
      courts,
      members: members.map((m) => m.user.fullName),
    });
  }
}
