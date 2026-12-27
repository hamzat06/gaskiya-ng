import { Injectable } from '@nestjs/common';
import { cleanUp, type CourtsResponse, type JudgeInfo, type JudgesResponse } from '@gaskiya/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { currentMember } from '../common/context/current-member.js';
import { Errors } from '../common/http/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Courts are shared reference data (seeded). Judges are shared too, plus the ones a firm adds,
 * which only that firm sees (decision 5, 27 Dec). Judge is a shared model, so the firm filter
 * here is written by hand: every judge query must include `visibleJudges`.
 */
@Injectable()
export class CourtsService {
  constructor(private readonly prisma: PrismaService) {}

  async courts(): Promise<CourtsResponse> {
    const courts = await this.prisma.db.court.findMany({
      orderBy: [{ state: 'asc' }, { courtType: 'asc' }, { division: 'asc' }],
      select: { id: true, state: true, courtType: true, division: true, name: true },
    });
    return { courts };
  }

  async judges(courtId: string): Promise<JudgesResponse> {
    const { firmId } = currentMember();
    await this.court(courtId);
    const rows = await this.prisma.db.judge.findMany({
      where: { courtId, ...visibleJudges(firmId) },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, addedByFirmId: true },
    });
    return { judges: rows.map((j) => toInfo(j, firmId)) };
  }

  /** Adds a judge for this firm, or returns the one already on the list with the same name. */
  async add(courtId: string, name: string): Promise<JudgeInfo> {
    const { firmId } = currentMember();
    await this.court(courtId);
    const nameNorm = cleanUp(name);
    const find = () =>
      this.prisma.db.judge.findFirst({
        where: { courtId, nameNorm, ...visibleJudges(firmId) },
        // Prefer the shared entry over the firm's own copy.
        orderBy: { addedByFirmId: { sort: 'asc', nulls: 'first' } },
        select: { id: true, name: true, addedByFirmId: true },
      });
    const existing = await find();
    if (existing) return toInfo(existing, firmId);
    try {
      const row = await this.prisma.db.judge.create({
        data: { courtId, name, nameNorm, addedByFirmId: firmId },
        select: { id: true, name: true, addedByFirmId: true },
      });
      return toInfo(row, firmId);
    } catch (e) {
      // Someone in the firm added the same name at the same moment.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        return toInfo((await find())!, firmId);
      throw e;
    }
  }

  private async court(id: string) {
    const court = await this.prisma.db.court.findUnique({ where: { id }, select: { id: true } });
    if (!court) throw Errors.notFound();
  }
}

export function visibleJudges(firmId: string): Prisma.JudgeWhereInput {
  return { OR: [{ addedByFirmId: null }, { addedByFirmId: firmId }] };
}

function toInfo(
  j: { id: string; name: string; addedByFirmId: string | null },
  firmId: string,
): JudgeInfo {
  return { id: j.id, name: j.name, addedByYourFirm: j.addedByFirmId === firmId };
}
