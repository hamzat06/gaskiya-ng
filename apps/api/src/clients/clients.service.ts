import { Injectable } from '@nestjs/common';
import {
  ClientBody,
  type ClientDetail,
  ClientsQuery,
  type ClientsResponse,
  cleanUp,
  PAGE_SIZE,
} from '@gaskiya/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { auditFirm, changedFields } from '../audit/audit.js';
import { caseSummarySelect, toCaseSummary } from '../cases/case-summary.js';
import { visibleCases } from '../cases/case-access.js';
import { type CurrentMember, currentMember } from '../common/context/current-member.js';
import { Errors } from '../common/http/app-error.js';
import { lockFirm, type ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';

type ClientInput = z.output<typeof ClientBody>;
type ListQuery = z.output<typeof ClientsQuery>;

/**
 * Name or phone search. Phone numbers are stored as E.164 (+2348031234567), so "0803 123" and
 * "+234 803 123" are both reduced to the national digits ("803123") before matching.
 */
export function clientSearch(q: string | undefined): Prisma.ClientWhereInput {
  if (!q) return {};
  const or: Prisma.ClientWhereInput[] = [];
  const norm = cleanUp(q);
  if (norm) or.push({ nameNorm: { contains: norm } });
  const typed = q.replace(/\D/g, '');
  const digits = typed.replace(/^(234|0)/, '');
  if (typed.length >= 4 && digits) or.push({ phone: { contains: digits } });
  return or.length ? { OR: or } : { id: { in: [] } };
}

/**
 * Clients are visible to everyone in the firm (decision 1, 27 Dec): assignment rules apply to
 * cases, so a client's case list and case count only include cases the person may see.
 */
@Injectable()
export class ClientsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The clients list's filter; exports use the same one. */
  listWhere(query: Pick<ListQuery, 'q'>): Prisma.ClientWhereInput {
    return { deletedAt: null, ...clientSearch(query.q) };
  }

  async list(query: ListQuery): Promise<ClientsResponse> {
    const me = currentMember();
    const rows = await this.prisma.db.client.findMany({
      where: this.listWhere(query),
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: (query.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
      select: {
        id: true,
        type: true,
        name: true,
        phone: true,
        email: true,
        _count: { select: { cases: { where: visibleCases(me) } } },
      },
    });
    return {
      clients: rows
        .slice(0, PAGE_SIZE)
        .map(({ _count, ...c }) => ({ ...c, caseCount: _count.cases })),
      page: query.page,
      hasMore: rows.length > PAGE_SIZE,
    };
  }

  async get(id: string): Promise<ClientDetail> {
    const me = currentMember();
    const c = await this.prisma.db.client.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        type: true,
        name: true,
        phone: true,
        email: true,
        address: true,
        notes: true,
        createdAt: true,
        updatesAgreed: true,
        updatesAgreedAt: true,
        updatesAgreedByName: true,
        cases: {
          where: visibleCases(me),
          orderBy: { updatedAt: 'desc' },
          select: caseSummarySelect(),
        },
      },
    });
    if (!c) throw Errors.notFound();
    const { updatesAgreed, updatesAgreedAt, updatesAgreedByName, ...rest } = c;
    const cases = c.cases.map(toCaseSummary);
    return {
      ...rest,
      createdAt: c.createdAt.toISOString(),
      caseCount: cases.length,
      cases,
      updates: {
        agreed: updatesAgreed,
        at: updatesAgreedAt?.toISOString() ?? null,
        byName: updatesAgreedByName,
      },
    };
  }

  async create(input: ClientInput): Promise<ClientDetail> {
    const me = currentMember();
    const { agreedToUpdates, ...body } = input;
    const row = await this.prisma.db.$transaction(async (tx) => {
      const row = await tx.client.create({
        data: {
          ...body,
          ...consentData(me, !!agreedToUpdates),
          firmId: me.firmId,
          nameNorm: cleanUp(body.name),
          createdById: me.userId,
        },
        select: { id: true },
      });
      await auditFirm(tx, { action: 'client.created', entity: 'client', entityId: row.id });
      if (agreedToUpdates) await auditConsent(tx, row.id, true);
      return row;
    });
    return this.get(row.id);
  }

  async update(id: string, input: ClientInput): Promise<ClientDetail> {
    const me = currentMember();
    const { agreedToUpdates, ...body } = input;
    await this.prisma.db.$transaction(async (tx) => {
      const before = await tx.client.findFirst({ where: { id, deletedAt: null } });
      if (!before) throw Errors.notFound();
      const consentChanged =
        agreedToUpdates !== undefined && agreedToUpdates !== before.updatesAgreed;
      await tx.client.update({
        where: { id },
        data: {
          ...body,
          ...(consentChanged ? consentData(me, agreedToUpdates) : {}),
          nameNorm: cleanUp(body.name),
        },
      });
      if (consentChanged) await auditConsent(tx, id, agreedToUpdates);
      const fields = changedFields(before, body);
      if (fields.length)
        await auditFirm(tx, {
          action: 'client.updated',
          entity: 'client',
          entityId: id,
          changes: { fields },
        });
    });
    return this.get(id);
  }

  /**
   * Admin only. A client whose cases are not all in trash stays put (decision 4): trash those
   * cases, or move them to another client, first.
   */
  async trash(id: string): Promise<void> {
    const me = currentMember();
    await this.prisma.db.$transaction(async (tx) => {
      // Same lock as case writes, so a case can't be added to this client while it is trashed.
      await lockFirm(tx, me.firmId);
      const client = await tx.client.findFirst({
        where: { id, deletedAt: null },
        select: { id: true },
      });
      if (!client) throw Errors.notFound();
      const open = await tx.case.count({ where: { clientId: id, deletedAt: null } });
      if (open)
        throw Errors.conflict(
          `This client has ${open} ${open === 1 ? 'case' : 'cases'}. Move ${open === 1 ? 'it' : 'them'} to trash, or to another client, first.`,
        );
      await tx.client.update({
        where: { id },
        data: { deletedAt: new Date(), deletedById: me.userId },
      });
      await auditFirm(tx, { action: 'client.trashed', entity: 'client', entityId: id });
    });
  }
}

/** "Agreed to receive updates" turned on or off: who changed it and when. */
function consentData(me: CurrentMember, agreed: boolean) {
  return {
    updatesAgreed: agreed,
    updatesAgreedAt: new Date(),
    updatesAgreedById: me.userId,
    updatesAgreedByName: me.userName,
  };
}

async function auditConsent(tx: Pick<ScopedTx, 'auditLog'>, clientId: string, agreed: boolean) {
  await auditFirm(tx, {
    action: agreed ? 'client.updates_agreed' : 'client.updates_withdrawn',
    entity: 'client',
    entityId: clientId,
  });
}
