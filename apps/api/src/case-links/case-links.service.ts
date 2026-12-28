import { Injectable } from '@nestjs/common';
import {
  CASE_LINK_DAYS,
  type CaseLinkBlock,
  CaseLinkOnBody,
  type CaseLinkState,
  type CaseLinkStatus,
  CaseLinkTitleBody,
  maskEmail,
  planHas,
} from '@gaskiya/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { auditFirm } from '../audit/audit.js';
import { visibleCases } from '../cases/case-access.js';
import { type CurrentMember, currentMember } from '../common/context/current-member.js';
import { RequestContextStore } from '../common/context/request-context.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { caseLinkTemplate } from '../notifications/email.templates.js';
import { EmailService } from '../notifications/email.service.js';
import type { ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { linkUrl, newToken, tokenHash } from './case-link-crypto.js';

type OnInput = z.output<typeof CaseLinkOnBody>;
type TitleInput = z.output<typeof CaseLinkTitleBody>;

const caseSelect = {
  id: true,
  title: true,
  client: { select: { email: true, updatesAgreed: true } },
  link: true,
} satisfies Prisma.CaseSelect;
type CaseRow = Prisma.CaseGetPayload<{ select: typeof caseSelect }>;

const daysFromNow = (days: number, now = new Date()) => new Date(now.getTime() + days * 864e5);

function stateOf(link: CaseRow['link'], now = new Date()): CaseLinkState {
  if (!link || link.revokedAt) return 'OFF';
  return link.expiresAt <= now ? 'EXPIRED' : 'ON';
}

/**
 * Case update links, firm side (SPEC "Case update link", built 28 Dec 2026). Lawyers on the case
 * and Admins manage it; Staff see the status. Every change is audited on the case's history; the
 * link itself is returned only in the answer that made it, because only its hash is kept.
 */
@Injectable()
export class CaseLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  async status(caseId: string): Promise<CaseLinkStatus> {
    const me = currentMember();
    const c = await this.findCase(this.prisma.db, me, caseId);
    return this.toStatus(me, c, null);
  }

  async turnOn(caseId: string, body: OnInput): Promise<CaseLinkStatus> {
    const me = currentMember();
    const token = newToken();
    const c = await this.prisma.db.$transaction(async (tx) => {
      const c = await this.findCase(tx, me, caseId);
      this.mustBeAllowed(c);
      if (stateOf(c.link) !== 'OFF')
        throw Errors.conflict('The client link is already on for this case.');
      const fields = {
        tokenHash: tokenHash(token),
        clientTitle: body.clientTitle,
        expiresAt: daysFromNow(CASE_LINK_DAYS),
        revokedAt: null,
        failedTries: 0,
        lockedUntil: null,
        lastViewedAt: null,
        viewCount: 0,
        createdById: me.userId,
        createdByName: me.userName,
        createdAt: new Date(),
      };
      if (c.link) {
        await this.forgetVisits(tx, c.link.id);
        await tx.caseLink.update({ where: { id: c.link.id }, data: fields });
      } else {
        await tx.caseLink.create({ data: { firmId: me.firmId, caseId, ...fields } });
      }
      await auditFirm(tx, {
        action: 'case.link_turned_on',
        entity: 'case',
        entityId: caseId,
        changes: { expiresAt: fields.expiresAt.toISOString() },
      });
      return this.findCase(tx, me, caseId);
    });
    return this.toStatus(me, c, linkUrl(token));
  }

  async setTitle(caseId: string, body: TitleInput): Promise<CaseLinkStatus> {
    const me = currentMember();
    const c = await this.prisma.db.$transaction(async (tx) => {
      const c = await this.findCase(tx, me, caseId);
      if (stateOf(c.link) === 'OFF' || !c.link) throw Errors.conflict('The client link is off.');
      await tx.caseLink.update({
        where: { id: c.link.id },
        data: { clientTitle: body.clientTitle },
      });
      // No client text in the audit log: only that it changed.
      await auditFirm(tx, { action: 'case.link_title_changed', entity: 'case', entityId: caseId });
      return this.findCase(tx, me, caseId);
    });
    return this.toStatus(me, c, null);
  }

  /** "Get a new link": the old one stops working at once. */
  async newLink(caseId: string): Promise<CaseLinkStatus> {
    const me = currentMember();
    const { c, token } = await this.rotate(me, caseId, 'case.link_new');
    return this.toStatus(me, c, linkUrl(token));
  }

  /** Emails a fresh link to the client's address on file (the old link stops working). */
  async send(caseId: string): Promise<CaseLinkStatus> {
    const me = currentMember();
    const { c, token } = await this.rotate(me, caseId, 'case.link_sent');
    const firm = await this.prisma.db.firm.findFirstOrThrow({
      select: { name: true, email: true },
    });
    const sent = await this.email.send({
      to: c.client.email!,
      firmId: me.firmId,
      email: caseLinkTemplate({
        firmName: firm.name,
        firmEmail: firm.email,
        clientTitle: c.link!.clientTitle,
        url: linkUrl(token),
      }),
    });
    if (!sent)
      throw new AppError(
        'EMAIL_FAILED',
        502,
        "The email couldn't be sent. The new link below works: copy it, or try again.",
      );
    return this.toStatus(me, c, linkUrl(token));
  }

  async renew(caseId: string): Promise<CaseLinkStatus> {
    const me = currentMember();
    const c = await this.prisma.db.$transaction(async (tx) => {
      const c = await this.findCase(tx, me, caseId);
      if (stateOf(c.link) === 'OFF' || !c.link) throw Errors.conflict('The client link is off.');
      this.mustBeAllowed(c);
      const expiresAt = daysFromNow(CASE_LINK_DAYS);
      await tx.caseLink.update({ where: { id: c.link.id }, data: { expiresAt } });
      await auditFirm(tx, {
        action: 'case.link_renewed',
        entity: 'case',
        entityId: caseId,
        changes: { expiresAt: expiresAt.toISOString() },
      });
      return this.findCase(tx, me, caseId);
    });
    return this.toStatus(me, c, null);
  }

  async turnOff(caseId: string): Promise<CaseLinkStatus> {
    const me = currentMember();
    const c = await this.prisma.db.$transaction(async (tx) => {
      const c = await this.findCase(tx, me, caseId);
      if (c.link && !c.link.revokedAt) {
        await tx.caseLink.update({ where: { id: c.link.id }, data: { revokedAt: new Date() } });
        await this.forgetVisits(tx, c.link.id);
        await auditFirm(tx, { action: 'case.link_turned_off', entity: 'case', entityId: caseId });
      }
      return this.findCase(tx, me, caseId);
    });
    return this.toStatus(me, c, null);
  }

  // ───────────── helpers ─────────────

  private async rotate(me: CurrentMember, caseId: string, action: string) {
    const token = newToken();
    const c = await this.prisma.db.$transaction(async (tx) => {
      const c = await this.findCase(tx, me, caseId);
      if (stateOf(c.link) !== 'ON' || !c.link)
        throw Errors.conflict(
          stateOf(c.link) === 'EXPIRED'
            ? 'The client link has expired. Renew it first.'
            : 'The client link is off.',
        );
      this.mustBeAllowed(c);
      await this.forgetVisits(tx, c.link.id);
      await tx.caseLink.update({
        where: { id: c.link.id },
        data: { tokenHash: tokenHash(token), failedTries: 0, lockedUntil: null },
      });
      await auditFirm(tx, {
        action,
        entity: 'case',
        entityId: caseId,
        changes: action === 'case.link_sent' ? { to: maskEmail(c.client.email!) } : null,
      });
      return this.findCase(tx, me, caseId);
    });
    return { c, token };
  }

  /** A new token or turning off ends every code and open visit of the old one. */
  private async forgetVisits(tx: ScopedTx, linkId: string) {
    await tx.caseLinkCode.deleteMany({ where: { linkId } });
    await tx.caseLinkVisit.deleteMany({ where: { linkId } });
  }

  /** Lawyers and Staff only reach cases they're assigned to; anything else is 404. */
  private async findCase(
    tx: Pick<ScopedTx, 'case'>,
    me: CurrentMember,
    id: string,
  ): Promise<CaseRow> {
    const c = await tx.case.findFirst({ where: { id, ...visibleCases(me) }, select: caseSelect });
    if (!c) throw Errors.notFound();
    return c;
  }

  private blocked(c: CaseRow): CaseLinkBlock | null {
    const plan = RequestContextStore.get()?.firm?.plan ?? null;
    if (!planHas(plan, 'CLIENT_LINKS')) return 'PLAN';
    if (!c.client.updatesAgreed) return 'NO_CONSENT';
    if (!c.client.email) return 'NO_EMAIL';
    return null;
  }

  private mustBeAllowed(c: CaseRow) {
    const b = this.blocked(c);
    if (b === 'NO_CONSENT')
      throw Errors.conflict('Record on the client that they agreed to receive updates first.');
    if (b === 'NO_EMAIL')
      throw Errors.conflict('Add an email address for the client first: the codes go there.');
    // PLAN is refused earlier by the plan guard (RequiresFeature); this is the backstop.
    if (b === 'PLAN') throw Errors.forbidden();
  }

  private toStatus(me: CurrentMember, c: CaseRow, url: string | null): CaseLinkStatus {
    const link = c.link;
    const state = stateOf(link);
    const live = state !== 'OFF' && link;
    const locked =
      live && link.lockedUntil && link.lockedUntil > new Date() ? link.lockedUntil : null;
    return {
      state,
      blocked: this.blocked(c),
      canManage: me.role !== 'STAFF',
      caseTitle: c.title,
      clientTitle: live ? link.clientTitle : null,
      clientEmail: c.client.email ? maskEmail(c.client.email) : null,
      expiresAt: live ? link.expiresAt.toISOString() : null,
      createdByName: live ? link.createdByName : null,
      createdAt: live ? link.createdAt.toISOString() : null,
      lastViewedAt: live && link.lastViewedAt ? link.lastViewedAt.toISOString() : null,
      viewCount: live ? link.viewCount : 0,
      lockedUntil: locked ? locked.toISOString() : null,
      url,
    };
  }
}
