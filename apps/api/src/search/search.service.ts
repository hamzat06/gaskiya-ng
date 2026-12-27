import { Injectable } from '@nestjs/common';
import {
  type Closeness,
  cleanUp,
  type ConflictMatch,
  type ConflictResponse,
  MARK_END,
  MARK_START,
  type SearchResponse,
} from '@gaskiya/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { visibleCases } from '../cases/case-access.js';
import { searchWhere } from '../cases/cases.service.js';
import { clientSearch } from '../clients/clients.service.js';
import { type CurrentMember, currentMember } from '../common/context/current-member.js';
import { PrismaService } from '../prisma/prisma.service.js';

const PER_GROUP = 5;
const CONFLICT_LIMIT = 50;

/**
 * Top-bar search and the conflict check (SPEC "Search and conflict check").
 *
 * Raw SQL appears twice here (full-text and trigram matching, which Prisma can't express). Raw
 * queries skip the firm-scope extension, so each one names the firm itself, and its rows are then
 * re-read through the scoped client with case access applied before anything is returned.
 */
@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(q: string): Promise<SearchResponse> {
    const me = currentMember();
    const [cases, clients, documents] = await Promise.all([
      this.cases(me, q),
      this.clients(q),
      this.documents(me, q),
    ]);
    return { cases, clients, documents };
  }

  /** Title, suit number or a party's name; only cases the person can see. */
  private async cases(me: CurrentMember, q: string): Promise<SearchResponse['cases']> {
    const norm = cleanUp(q);
    const byParty: Prisma.CaseWhereInput[] = norm
      ? [{ parties: { some: { nameNorm: { contains: norm } } } }]
      : [];
    const rows = await this.prisma.db.case.findMany({
      where: { AND: [visibleCases(me), { OR: [searchWhere(q), ...byParty] }] },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: PER_GROUP,
      select: {
        id: true,
        title: true,
        suitNumber: true,
        status: true,
        client: { select: { name: true } },
        parties: norm
          ? { where: { nameNorm: { contains: norm } }, take: 1, select: { name: true } }
          : false,
      },
    });
    const lower = q.toLowerCase();
    return rows.map((c) => {
      const direct =
        c.title.toLowerCase().includes(lower) ||
        (!!norm && !!c.suitNumber && cleanUp(c.suitNumber).includes(norm));
      return {
        id: c.id,
        title: c.title,
        suitNumber: c.suitNumber,
        status: c.status,
        clientName: c.client.name,
        matchedParty: direct ? null : (c.parties?.[0]?.name ?? null),
      };
    });
  }

  /** Clients are visible to every role (decision 1, 27 Dec). */
  private async clients(q: string): Promise<SearchResponse['clients']> {
    return this.prisma.db.client.findMany({
      where: { deletedAt: null, ...clientSearch(q) },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: PER_GROUP,
      select: { id: true, name: true, type: true, phone: true },
    });
  }

  /** File names first, then words inside files, ranked by Postgres full-text search. */
  private async documents(me: CurrentMember, q: string): Promise<SearchResponse['documents']> {
    // Blocked (infected) files never show up in search.
    const visible: Prisma.DocumentWhereInput = {
      deletedAt: null,
      scanStatus: { not: 'INFECTED' },
      case: visibleCases(me),
    };
    const select = {
      id: true,
      caseId: true,
      fileName: true,
      docType: true,
      mimeType: true,
      case: { select: { title: true } },
    } satisfies Prisma.DocumentSelect;

    const byName = await this.prisma.db.document.findMany({
      where: { ...visible, fileName: { contains: q, mode: 'insensitive' } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PER_GROUP,
      select,
    });

    // Firm named explicitly: raw SQL has no firm-scope extension.
    const ranked = await this.prisma.unscoped.$queryRaw<{ document_id: string }[]>`
      SELECT t.document_id
      FROM document_texts t, websearch_to_tsquery('english', ${q}) query
      WHERE t.firm_id = ${me.firmId}::uuid AND t.tsv @@ query
      ORDER BY ts_rank(t.tsv, query) DESC
      LIMIT 50`;
    const seen = new Set(byName.map((d) => d.id));
    const ids = ranked.map((r) => r.document_id).filter((id) => !seen.has(id));
    // Re-read through the scoped client: firm, trash and case access all apply here.
    const allowed = ids.length
      ? await this.prisma.db.document.findMany({ where: { ...visible, id: { in: ids } }, select })
      : [];
    const order = new Map(ids.map((id, i) => [id, i]));
    const byText = allowed
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
      .slice(0, Math.max(0, PER_GROUP - byName.length));

    const snippets = await this.snippets(
      me.firmId,
      byText.map((d) => d.id),
      q,
    );
    return [...byName, ...byText].map((d) => ({
      id: d.id,
      caseId: d.caseId,
      caseTitle: d.case.title,
      fileName: d.fileName,
      docType: d.docType,
      mimeType: d.mimeType,
      snippet: snippets.get(d.id) ?? null,
    }));
  }

  /** A few words around the match, marked with MARK_START/MARK_END (never HTML). */
  private async snippets(firmId: string, ids: string[], q: string): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const options = `StartSel=${MARK_START}, StopSel=${MARK_END}, MaxWords=20, MinWords=8, MaxFragments=1, FragmentDelimiter=" … "`;
    const rows = await this.prisma.unscoped.$queryRaw<{ document_id: string; snippet: string }[]>`
      SELECT t.document_id,
             ts_headline('english',
               translate(left(t.content, 100000), ${MARK_START + MARK_END}, ''),
               websearch_to_tsquery('english', ${q}), ${options}) AS snippet
      FROM document_texts t
      WHERE t.firm_id = ${firmId}::uuid AND t.document_id = ANY(${ids}::uuid[])`;
    return new Map(
      rows.map((r) => [r.document_id, r.snippet.replace(/\s+/g, ' ').trim().slice(0, 300)]),
    );
  }

  /**
   * Every client and case party whose name is like the one typed, closed cases and trash
   * included. Parties on cases the person can't see keep their name, role and closeness, but not
   * the case (decision 2, 2 Jan).
   */
  async conflicts(name: string): Promise<ConflictResponse> {
    const me = currentMember();
    const norm = cleanUp(name);
    // Trigram matching (pg_trgm). `%` is whole-name similarity, `<%` finds the typed name inside a
    // longer one ("Okafor" in "Chidi Okafor"). Firm named explicitly: see the class comment.
    const rows = await this.prisma.unscoped.$queryRaw<
      { kind: 'CLIENT' | 'PARTY'; id: string; exact: boolean; score: number }[]
    >`
      SELECT kind, id, exact, score FROM (
        SELECT 'CLIENT' AS kind, c.id, c.name_norm = ${norm} AS exact,
               GREATEST(similarity(c.name, ${name}), word_similarity(${name}, c.name))::float8 AS score
        FROM clients c
        WHERE c.firm_id = ${me.firmId}::uuid
          AND (c.name % ${name} OR ${name} <% c.name OR c.name_norm = ${norm})
        UNION ALL
        SELECT 'PARTY', p.id, p.name_norm = ${norm},
               GREATEST(similarity(p.name, ${name}), word_similarity(${name}, p.name))::float8
        FROM case_parties p
        WHERE p.firm_id = ${me.firmId}::uuid
          AND (p.name % ${name} OR ${name} <% p.name OR p.name_norm = ${norm})
      ) m
      ORDER BY exact DESC, score DESC, kind, id
      LIMIT ${CONFLICT_LIMIT + 1}`;
    const hasMore = rows.length > CONFLICT_LIMIT;
    const top = rows.slice(0, CONFLICT_LIMIT);

    const clientIds = top.filter((r) => r.kind === 'CLIENT').map((r) => r.id);
    const partyIds = top.filter((r) => r.kind === 'PARTY').map((r) => r.id);
    const [clients, parties] = await Promise.all([
      clientIds.length
        ? this.prisma.db.client.findMany({
            where: { id: { in: clientIds } },
            select: { id: true, name: true, type: true, phone: true, deletedAt: true },
          })
        : [],
      partyIds.length
        ? this.prisma.db.caseParty.findMany({
            where: { id: { in: partyIds } },
            select: {
              id: true,
              name: true,
              role: true,
              case: {
                select: {
                  id: true,
                  title: true,
                  suitNumber: true,
                  status: true,
                  deletedAt: true,
                  assignments: {
                    where: { membershipId: me.membershipId },
                    select: { membershipId: true },
                  },
                },
              },
            },
          })
        : [],
    ]);
    const clientById = new Map(clients.map((c) => [c.id, c]));
    const partyById = new Map(parties.map((p) => [p.id, p]));

    const matches: ConflictMatch[] = [];
    for (const r of top) {
      const closeness: Closeness = r.exact ? 'EXACT' : r.score >= 0.6 ? 'VERY_CLOSE' : 'POSSIBLE';
      if (r.kind === 'CLIENT') {
        const c = clientById.get(r.id);
        if (!c) continue;
        matches.push({
          kind: 'CLIENT',
          id: c.id,
          name: c.name,
          closeness,
          type: c.type,
          phone: c.phone,
          trashed: !!c.deletedAt,
        });
      } else {
        const p = partyById.get(r.id);
        if (!p) continue;
        // Admins see every case, trash included. Others see a case only while assigned and live.
        const canSee = me.isAdmin || (!!p.case.assignments.length && !p.case.deletedAt);
        matches.push({
          kind: 'PARTY',
          id: p.id,
          name: p.name,
          closeness,
          role: p.role,
          case: canSee
            ? {
                id: p.case.id,
                title: p.case.title,
                suitNumber: p.case.suitNumber,
                status: p.case.status,
                trashed: !!p.case.deletedAt,
              }
            : null,
        });
      }
    }
    return { name, matches, hasMore };
  }
}
