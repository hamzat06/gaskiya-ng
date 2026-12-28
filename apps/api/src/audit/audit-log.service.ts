import { Injectable } from '@nestjs/common';
import {
  addDays,
  AUDIT_PAGE_SIZE,
  auditActionPrefixes,
  auditArea,
  type AuditEntry,
  AuditQuery,
  type AuditPeopleResponse,
  type AuditResponse,
  auditSentence,
  formatAmount,
  formatDateKey,
  INVOICE_STATUS_LABEL,
  lagosInstant,
  PAYMENT_METHOD_LABEL,
  type PaymentMethod,
  CASE_STATUS_LABEL,
  CHANNEL_LABEL,
  type NotificationChannel,
  PLAN_LABEL,
  ROLE_LABEL,
  type Role,
} from '@gaskiya/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { authorLabels } from '../common/author-labels.js';
import { Errors } from '../common/http/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Query = z.output<typeof AuditQuery>;
type Row = {
  id: string;
  createdAt: Date;
  userId: string | null;
  userName: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  changes: Prisma.JsonValue;
  ip: string | null;
};

/**
 * The read side of the audit log (SPEC "Audit log"): Admins view and filter their firm's
 * entries. Everything goes through the firm-scoped client, so only this firm's rows exist here.
 * There is no update or delete path, here or anywhere (database triggers refuse them too).
 *
 * Record names (case title, client, file name) are looked up live from the records themselves,
 * which Admins can already see; the log itself never holds client text.
 */
@Injectable()
export class AuditLogService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * One record's history. A case's includes its hearings, notes and documents (they carry
   * `caseId`). A case's and a client's include their invoices (decided 28 Dec 2026), trashed
   * ones too: everything that happened to each invoice, from draft to paid.
   */
  private async recordWhere(
    kind: 'case' | 'client' | 'document',
    id: string,
  ): Promise<Prisma.AuditLogWhereInput> {
    const own = { entity: kind, entityId: id };
    if (kind === 'document') return own;
    const invoices = await this.prisma.db.invoice.findMany({
      where: kind === 'case' ? { caseId: id } : { clientId: id },
      select: { id: true },
    });
    const ofInvoices = { entity: 'invoice', entityId: { in: invoices.map((i) => i.id) } };
    if (kind === 'client') return { OR: [own, ofInvoices] };
    return { OR: [own, { changes: { path: ['caseId'], equals: id } }, ofInvoices] };
  }

  async list(q: Query): Promise<AuditResponse> {
    const where: Prisma.AuditLogWhereInput[] = [];
    if (q.from) where.push({ createdAt: { gte: lagosInstant(q.from, '00:00') } });
    if (q.to) where.push({ createdAt: { lt: lagosInstant(addDays(q.to, 1), '00:00') } });
    if (q.userId) where.push({ userId: q.userId });
    if (q.area) {
      const { prefixes, exact } = auditActionPrefixes(q.area);
      where.push({
        OR: [
          ...prefixes.map((p) => ({ action: { startsWith: p } })),
          ...(exact.length ? [{ action: { in: exact } }] : []),
        ],
      });
      // firm.* holds the sign-in events too; those belong to "Sign-in and security".
      if (q.area === 'firm')
        where.push({ action: { notIn: auditActionPrefixes('security').exact } });
    }
    if (q.record && q.recordId) where.push(await this.recordWhere(q.record, q.recordId));
    const cursor = q.cursor ? readCursor(q.cursor) : null;
    if (q.cursor && !cursor)
      throw Errors.validation({ cursor: ['This page link is out of date.'] });
    if (cursor)
      where.push({
        OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }],
      });

    const rows = (await this.prisma.db.auditLog.findMany({
      where: { AND: where },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: AUDIT_PAGE_SIZE + 1,
      select: {
        id: true,
        createdAt: true,
        userId: true,
        userName: true,
        action: true,
        entity: true,
        entityId: true,
        changes: true,
        ip: true,
      },
    })) as Row[];
    const page = rows.slice(0, AUDIT_PAGE_SIZE);
    const last = page[page.length - 1];
    return {
      entries: await this.describe(page),
      nextCursor: rows.length > AUDIT_PAGE_SIZE && last ? writeCursor(last) : null,
    };
  }

  /** Everyone who appears in the log, labelled "(former member)" etc. as of now. */
  async people(): Promise<AuditPeopleResponse> {
    const rows = await this.prisma.db.auditLog.groupBy({
      by: ['userId', 'userName'],
      where: { userId: { not: null }, userName: { not: null } },
      _max: { createdAt: true },
    });
    // One name per person: the latest they were logged under.
    const latest = new Map<string, { name: string; at: Date }>();
    for (const r of rows) {
      const at = r._max.createdAt ?? new Date(0);
      const seen = latest.get(r.userId!);
      if (!seen || seen.at < at) latest.set(r.userId!, { name: r.userName!, at });
    }
    const label = await authorLabels(this.prisma.db, [...latest.keys()]);
    return {
      people: [...latest.entries()]
        .map(([userId, v]) => ({ userId, name: label(userId, v.name) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  private async describe(rows: Row[]): Promise<AuditEntry[]> {
    const db = this.prisma.db;
    const ids = (entity: string) => [
      ...new Set(rows.filter((r) => r.entity === entity && r.entityId).map((r) => r.entityId!)),
    ];
    // Each kind of record in one query. No deletedAt filter: trashed records still have names.
    const [cases, clients, documents, hearings, notes, members, invites, invoices, label] =
      await Promise.all([
        db.case.findMany({
          where: { id: { in: ids('case') } },
          select: { id: true, title: true, deletedAt: true },
        }),
        db.client.findMany({
          where: { id: { in: ids('client') } },
          select: { id: true, name: true, deletedAt: true },
        }),
        db.document.findMany({
          where: { id: { in: ids('document') } },
          select: { id: true, fileName: true, caseId: true, deletedAt: true },
        }),
        db.hearing.findMany({
          where: { id: { in: ids('hearing') } },
          select: { id: true, date: true, caseId: true, case: { select: { title: true } } },
        }),
        db.caseNote.findMany({
          where: { id: { in: ids('note') } },
          select: { id: true, caseId: true, case: { select: { title: true } } },
        }),
        db.membership.findMany({
          where: { id: { in: ids('membership') } },
          select: { id: true, role: true, user: { select: { fullName: true } } },
        }),
        db.invite.findMany({
          where: { id: { in: ids('invite') } },
          select: { id: true, email: true, role: true },
        }),
        db.invoice.findMany({
          where: { id: { in: ids('invoice') } },
          select: { id: true, number: true, deletedAt: true, client: { select: { name: true } } },
        }),
        authorLabels(
          db,
          rows.map((r) => r.userId),
        ),
      ]);
    const by = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
    const C = by(cases);
    const K = by(clients);
    const D = by(documents);
    const H = by(hearings);
    const N = by(notes);
    const M = by(members);
    const I = by(invites);
    const V = by(invoices);

    const record = (r: Row): AuditEntry['record'] => {
      if (!r.entityId) return null;
      const base = { kind: r.entity, id: r.entityId, trashed: false };
      switch (r.entity) {
        case 'case': {
          const c = C.get(r.entityId);
          return {
            ...base,
            name: c?.title ?? null,
            href: c ? `/cases/${c.id}` : null,
            trashed: !!c?.deletedAt,
          };
        }
        case 'client': {
          const c = K.get(r.entityId);
          return {
            ...base,
            name: c?.name ?? null,
            href: c ? `/clients/${c.id}` : null,
            trashed: !!c?.deletedAt,
          };
        }
        case 'document': {
          const d = D.get(r.entityId);
          return {
            ...base,
            name: d?.fileName ?? null,
            href: d ? `/cases/${d.caseId}?tab=documents` : null,
            trashed: !!d?.deletedAt,
          };
        }
        case 'hearing': {
          const h = H.get(r.entityId);
          const day = h ? formatDateKey(h.date.toISOString().slice(0, 10)) : null;
          return {
            ...base,
            name: h ? `${day} · ${h.case.title}` : null,
            href: h ? `/cases/${h.caseId}` : null,
          };
        }
        case 'note': {
          const n = N.get(r.entityId);
          return {
            ...base,
            name: n ? `Note on ${n.case.title}` : null,
            href: n ? `/cases/${n.caseId}` : null,
          };
        }
        case 'membership': {
          const m = M.get(r.entityId);
          return {
            ...base,
            name: m ? `${m.user.fullName} (${ROLE_LABEL[m.role]})` : null,
            href: null,
          };
        }
        case 'invoice': {
          const v = V.get(r.entityId);
          return {
            ...base,
            name: v ? `${v.number ?? 'Draft invoice'} · ${v.client.name}` : null,
            href: v && !v.deletedAt ? `/invoices/${v.id}` : null,
            trashed: !!v?.deletedAt,
          };
        }
        case 'invite': {
          const i = I.get(r.entityId);
          return { ...base, name: i ? `${i.email} (${ROLE_LABEL[i.role]})` : null, href: null };
        }
        // The firm and its subscription: the record is the firm itself, no name needed.
        default:
          return null;
      }
    };

    return rows.map((r) => ({
      id: r.id,
      at: r.createdAt.toISOString(),
      actor: { id: r.userId, name: r.userName ? label(r.userId, r.userName) : 'System' },
      action: r.action,
      area: auditArea(r.action),
      sentence: auditSentence(r.action),
      record: record(r),
      details: details(r.changes),
      ip: r.ip,
    }));
  }
}

const writeCursor = (r: Row) =>
  Buffer.from(`${r.createdAt.toISOString()}|${r.id}`).toString('base64url');

function readCursor(raw: string): { at: Date; id: string } | null {
  const [at, id] = Buffer.from(raw, 'base64url').toString().split('|');
  const date = at ? new Date(at) : null;
  return date && !Number.isNaN(date.getTime()) && id && /^[0-9a-f-]{36}$/.test(id)
    ? { at: date, id }
    : null;
}

/** Field names as plain words: "brandColour" → "brand colour", "fileName" → "file name". */
const FIELD_WORDS: Record<string, string> = {
  suitNumber: 'suit number',
  courtId: 'court',
  judgeId: 'judge',
  clientId: 'client',
  caseType: 'case type',
  fileName: 'file name',
  docType: 'document type',
  brandColour: 'colour',
  nbaNumber: 'NBA number',
  startsAt: 'time',
  purposeDetail: 'purpose',
};
const word = (f: string) => FIELD_WORDS[f] ?? f.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

const STATUS_WORDS: Record<string, string> = {
  ...CASE_STATUS_LABEL,
  ...INVOICE_STATUS_LABEL,
  TRIAL: 'Trial',
  GRACE: 'Grace period',
  EXPIRED: 'Ended',
  CANCELLED: 'Cancelled',
};
const status = (s: unknown) => (typeof s === 'string' ? (STATUS_WORDS[s] ?? s) : String(s));
const planName = (p: unknown) =>
  typeof p === 'string' && p in PLAN_LABEL ? PLAN_LABEL[p as keyof typeof PLAN_LABEL] : String(p);
const interval = (i: unknown) => (i === 'YEARLY' ? 'yearly' : i === 'MONTHLY' ? 'monthly' : '');
const METHOD_WORDS: Record<string, string> = {
  login: 'at login',
  pick: 'picked after login',
  'firm-sign-in': 'with password',
  invite: 'by joining from an invite',
  'new-firm': 'by creating the firm',
};

/**
 * Turns the stored `changes` (field names, roles, statuses and counts only) into plain words.
 * Ids, payment references and session ids are not shown.
 */
function details(changes: Prisma.JsonValue): string[] {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return [];
  const c = changes as Record<string, unknown>;
  const out: string[] = [];
  if (Array.isArray(c.fields) && c.fields.length)
    out.push(`Changed: ${c.fields.map((f) => word(String(f))).join(', ')}`);
  if (c.status && typeof c.status === 'object') {
    const s = c.status as { from?: unknown; to?: unknown };
    out.push(`Status: ${status(s.from)} → ${status(s.to)}`);
  } else if (typeof c.status === 'string') out.push(`Status: ${status(c.status)}`);
  if (typeof c.role === 'string' && c.role in ROLE_LABEL)
    out.push(`Role: ${ROLE_LABEL[c.role as Role]}`);
  if (c.role && typeof c.role === 'object') {
    const r = c.role as { from?: Role; to?: Role };
    if (r.from && r.to) out.push(`Role: ${ROLE_LABEL[r.from]} → ${ROLE_LABEL[r.to]}`);
  }
  if (c.from && c.to && typeof c.from === 'string' && typeof c.to === 'string')
    out.push(`Plan: ${planName(c.from)} → ${planName(c.to)}`);
  else if (typeof c.plan === 'string')
    out.push(`Plan: ${planName(c.plan)} ${interval(c.interval)}`.trim());
  if (typeof c.amount === 'string') out.push(`Amount: ${c.amount}`);
  if (typeof c.charged === 'string') out.push(`Charged: ${c.charged}`);
  if (typeof c.assignees === 'number')
    out.push(
      c.assignees
        ? `Assigned to ${c.assignees} ${c.assignees === 1 ? 'person' : 'people'}`
        : 'No one assigned',
    );
  if (Array.isArray(c.added) || Array.isArray(c.removed)) {
    const a = Array.isArray(c.added) ? c.added.length : 0;
    const r = Array.isArray(c.removed) ? c.removed.length : 0;
    out.push(`Added ${a}, removed ${r}`);
  }
  if (typeof c.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.date))
    out.push(`Hearing date: ${formatDateKey(c.date)}`);
  if (c.adjourned === true) out.push('Adjourned, next hearing added');
  if (c.withReason === true) out.push('With a reason');
  if (typeof c.casesLeft === 'number' && c.casesLeft > 0) out.push(`Cases left: ${c.casesLeft}`);
  if (typeof c.method === 'string' && METHOD_WORDS[c.method])
    out.push(`How: ${METHOD_WORDS[c.method]}`);
  // Invoices: amounts, numbers and methods only; payment references are never shown.
  if (typeof c.number === 'string') out.push(`Number: ${c.number}`);
  if (typeof c.amountKobo === 'number') out.push(`Amount: ${formatAmount(c.amountKobo)}`);
  if (typeof c.method === 'string' && c.method in PAYMENT_METHOD_LABEL)
    out.push(`How: ${PAYMENT_METHOD_LABEL[c.method as PaymentMethod]}`);
  if (c.emailed === true) out.push('Emailed to the client');
  if (c.emailed === false) out.push('Marked as sent, not emailed');
  if (typeof c.copiedFrom === 'string') out.push(`Copied from ${c.copiedFrom}`);
  if (typeof c.reminder === 'number') out.push(`Reminder ${c.reminder} of 3`);
  if (Array.isArray(c.channels) && c.channels.length)
    out.push(
      `By: ${c.channels.map((ch) => CHANNEL_LABEL[ch as NotificationChannel] ?? String(ch)).join(', ')}`,
    );
  if (c.newAccount === true) out.push('New account');
  if (c.rejoined === true) out.push('Rejoined');
  return out;
}
