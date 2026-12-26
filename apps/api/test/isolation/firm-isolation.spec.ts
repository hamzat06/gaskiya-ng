import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RequestContextStore, runAsFirm } from '../../src/common/context/request-context.js';
import { FIRM_OWNED_MODELS } from '../../src/prisma/firm-scope.extension.js';
import { db, resetDatabase, unscoped } from '../helpers/db.js';
import { createCourt, createFirmFixture, type FirmFixture } from '../helpers/fixtures.js';

let A: FirmFixture;
let B: FirmFixture;

const asA = <T>(fn: () => T | PromiseLike<T>) => runAsFirm(A.firm, fn);
const asB = <T>(fn: () => T | PromiseLike<T>) => runAsFirm(B.firm, fn);

/** Prisma delegate name for a model: "CaseParty" -> "caseParty". */
const delegate = (model: string) =>
  (db as unknown as Record<string, { findMany: (a?: object) => Promise<{ firmId: string }[]> }>)[
    model[0]!.toLowerCase() + model.slice(1)
  ]!;
const unscopedDelegate = (model: string) =>
  (unscoped as unknown as Record<string, { count: (a?: object) => Promise<number> }>)[
    model[0]!.toLowerCase() + model.slice(1)
  ]!;

beforeAll(async () => {
  await resetDatabase();
  const court = await createCourt();
  A = await createFirmFixture('A', court);
  B = await createFirmFixture('B', court);
});

afterAll(async () => {
  await unscoped.$disconnect();
});

describe('1. Reads: firm A never sees firm B', () => {
  it.each([...FIRM_OWNED_MODELS])('%s.findMany returns only firm A rows', async (model) => {
    // The fixture must actually contain B rows, or this test proves nothing.
    expect(await unscopedDelegate(model).count({ where: { firmId: B.firm.id } })).toBeGreaterThan(
      0,
    );
    const rows = await asA(() => delegate(model).findMany());
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.firmId === A.firm.id)).toBe(true);
  });

  it('clients: findUnique, findFirst, findUniqueOrThrow, count, aggregate, groupBy', async () => {
    await asA(async () => {
      expect(await db.client.findUnique({ where: { id: B.client.id } })).toBeNull();
      expect(await db.client.findFirst({ where: { name: B.client.name } })).toBeNull();
      await expect(db.client.findUniqueOrThrow({ where: { id: B.client.id } })).rejects.toThrow();
      expect(await db.client.count()).toBe(1);
      expect(await db.client.count({ where: { id: B.client.id } })).toBe(0);
      const agg = await db.client.aggregate({ _count: { _all: true } });
      expect(agg._count._all).toBe(1);
      const groups = await db.client.groupBy({ by: ['firmId'], _count: { _all: true } });
      expect(groups).toEqual([{ firmId: A.firm.id, _count: { _all: 1 } }]);
    });
  });

  it('cases: lookups by id, suit number and party name find nothing from B', async () => {
    await asA(async () => {
      expect(await db.case.findUnique({ where: { id: B.case.id } })).toBeNull();
      expect(
        await db.case.findFirst({ where: { suitNumberNorm: B.case.suitNumberNorm } }),
      ).toBeNull();
      expect(
        await db.case.findMany({ where: { parties: { some: { nameNorm: B.party.nameNorm } } } }),
      ).toEqual([]);
      const viaClient = await db.client.findMany({ include: { cases: true } });
      expect(viaClient.flatMap((c) => c.cases).every((k) => k.firmId === A.firm.id)).toBe(true);
    });
  });

  it('an explicit firmId filter for firm B returns nothing', async () => {
    await asA(async () => {
      expect(await db.client.findMany({ where: { firmId: B.firm.id } })).toEqual([]);
      expect(
        await db.case.findMany({ where: { firmId: { in: [A.firm.id, B.firm.id] } } }),
      ).toHaveLength(1);
    });
  });
});

describe('2. Updates: firm A cannot change firm B', () => {
  it('update by B id fails and B is unchanged', async () => {
    await asA(async () => {
      await expect(
        db.client.update({ where: { id: B.client.id }, data: { name: 'Hacked' } }),
      ).rejects.toThrow();
      await expect(
        db.case.update({ where: { id: B.case.id }, data: { title: 'Hacked' } }),
      ).rejects.toThrow();
    });
    expect((await unscoped.client.findUniqueOrThrow({ where: { id: B.client.id } })).name).toBe(
      B.client.name,
    );
    expect((await unscoped.case.findUniqueOrThrow({ where: { id: B.case.id } })).title).toBe(
      B.case.title,
    );
  });

  it('updateMany without a filter only touches firm A', async () => {
    const result = await asA(() => db.case.updateMany({ data: { status: 'ADJOURNED' } }));
    expect(result.count).toBe(1);
    expect((await unscoped.case.findUniqueOrThrow({ where: { id: B.case.id } })).status).toBe(
      'ACTIVE',
    );
    await asA(() => db.case.updateMany({ data: { status: 'ACTIVE' } }));
  });

  it('upsert on a B id creates in A instead of changing B', async () => {
    const created = await asA(() =>
      db.client.upsert({
        where: { id: B.client.id },
        update: { name: 'Hacked' },
        create: { type: 'CORPORATE', name: 'Upserted', nameNorm: 'UPSERTED' } as never,
      }),
    );
    expect(created.firmId).toBe(A.firm.id);
    expect(created.id).not.toBe(B.client.id);
    expect((await unscoped.client.findUniqueOrThrow({ where: { id: B.client.id } })).name).toBe(
      B.client.name,
    );
    await unscoped.client.delete({ where: { id: created.id } });
  });
});

describe('3. Deletes: firm A cannot delete firm B', () => {
  it('delete by B id fails, deleteMany removes nothing, B rows remain', async () => {
    await asA(async () => {
      await expect(db.client.delete({ where: { id: B.client.id } })).rejects.toThrow();
      await expect(db.case.delete({ where: { id: B.case.id } })).rejects.toThrow();
      expect((await db.caseNote.deleteMany({ where: { id: B.note.id } })).count).toBe(0);
      expect((await db.client.deleteMany({ where: { id: B.client.id } })).count).toBe(0);
    });
    expect(await unscoped.client.count({ where: { id: B.client.id } })).toBe(1);
    expect(await unscoped.case.count({ where: { id: B.case.id } })).toBe(1);
    expect(await unscoped.caseNote.count({ where: { id: B.note.id } })).toBe(1);
  });
});

describe('4. Creates are stamped with the active firm', () => {
  it('fills in firm A', async () => {
    const c = await asA(() =>
      db.client.create({ data: { type: 'INDIVIDUAL', name: 'New', nameNorm: 'NEW' } as never }),
    );
    expect(c.firmId).toBe(A.firm.id);
    await unscoped.client.delete({ where: { id: c.id } });
  });

  it('refuses firm B as firmId, a firm relation, or in createMany', async () => {
    await asA(async () => {
      await expect(
        db.client.create({
          data: { firmId: B.firm.id, type: 'INDIVIDUAL', name: 'x', nameNorm: 'X' },
        }),
      ).rejects.toThrow(/does not match the active firm/);
      await expect(
        db.client.create({
          data: {
            firm: { connect: { id: B.firm.id } },
            type: 'INDIVIDUAL',
            name: 'x',
            nameNorm: 'X',
          },
        }),
      ).rejects.toThrow(/firm-scope/);
      await expect(
        db.client.createMany({
          data: [
            { type: 'INDIVIDUAL', name: 'ok', nameNorm: 'OK' } as never,
            { firmId: B.firm.id, type: 'INDIVIDUAL', name: 'x', nameNorm: 'X' },
          ],
        }),
      ).rejects.toThrow(/does not match the active firm/);
    });
    expect(await unscoped.client.count({ where: { nameNorm: { in: ['X', 'OK'] } } })).toBe(0);
  });
});

describe('5. Cross-firm references are rejected by the database', () => {
  it('a case for B’s client', async () => {
    await expect(
      asA(() =>
        db.case.create({
          data: { clientId: B.client.id, title: 'x', caseType: 'CIVIL' } as never,
        }),
      ),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('a hearing, note, party or document on B’s case', async () => {
    await asA(async () => {
      await expect(
        db.hearing.create({
          data: {
            caseId: B.case.id,
            date: new Date('2027-01-20'),
            startsAt: new Date('2027-01-20T08:00:00Z'),
            purpose: 'HEARING',
            createdByName: 'x',
          } as never,
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
      await expect(
        db.caseNote.create({ data: { caseId: B.case.id, authorName: 'x', body: 'x' } as never }),
      ).rejects.toMatchObject({ code: 'P2003' });
      await expect(
        db.caseParty.create({
          data: { caseId: B.case.id, name: 'x', nameNorm: 'X', role: 'OTHER' } as never,
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
      await expect(
        db.document.create({
          data: {
            caseId: B.case.id,
            docType: 'OTHER',
            storageKey: 'x',
            fileName: 'x',
            mimeType: 'x',
            sizeBytes: 1n,
            uploadedByName: 'x',
          } as never,
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    });
    expect(await unscoped.hearing.count({ where: { caseId: B.case.id } })).toBe(1);
  });

  it('assigning B’s member to A’s case', async () => {
    await expect(
      asA(() =>
        db.caseAssignment.create({
          data: { caseId: A.case.id, membershipId: B.membership.id } as never,
        }),
      ),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('linking a relation with connect is refused', async () => {
    await expect(
      asA(() =>
        db.case.update({
          where: { id: A.case.id },
          data: { client: { connect: { id: B.client.id } } },
        }),
      ),
    ).rejects.toThrow(/foreign-key field/);
  });
});

describe('6. A record can never move to another firm', () => {
  it('update, updateMany and upsert refuse a new firmId', async () => {
    await asA(async () => {
      await expect(
        db.client.update({ where: { id: A.client.id }, data: { firmId: B.firm.id } }),
      ).rejects.toThrow(/firm/);
      await expect(db.case.updateMany({ data: { firmId: B.firm.id } })).rejects.toThrow(/firm/);
      await expect(
        db.client.upsert({
          where: { id: A.client.id },
          update: { firmId: B.firm.id },
          create: { type: 'INDIVIDUAL', name: 'x', nameNorm: 'X' } as never,
        }),
      ).rejects.toThrow(/firm/);
    });
    expect((await unscoped.client.findUniqueOrThrow({ where: { id: A.client.id } })).firmId).toBe(
      A.firm.id,
    );
  });
});

describe('7. Shared models cannot be used to reach firm data', () => {
  it.each([
    ['court include cases', () => db.court.findMany({ include: { cases: true } })],
    [
      'court _count cases',
      () => db.court.findMany({ select: { _count: { select: { cases: true } } } }),
    ],
    [
      'court where cases',
      () => db.court.findMany({ where: { cases: { some: { title: { contains: 'B' } } } } }),
    ],
    ['court orderBy cases', () => db.court.findMany({ orderBy: { cases: { _count: 'desc' } } })],
    ['judge include cases', () => db.judge.findMany({ include: { cases: true } })],
    ['user include memberships', () => db.user.findMany({ include: { memberships: true } })],
    ['user where memberships', () => db.user.findMany({ where: { memberships: { some: {} } } })],
    [
      'case -> court -> cases',
      () => db.case.findMany({ include: { court: { include: { cases: true } } } }),
    ],
    [
      'membership -> user -> memberships',
      () => db.membership.findMany({ include: { user: { include: { memberships: true } } } }),
    ],
  ] as [string, () => PromiseLike<unknown>][])('%s is refused', async (_name, run) => {
    await expect(asA(run)).rejects.toThrow(/is shared; it cannot reach firm data/);
  });

  it('plain shared reads still work', async () => {
    expect(await asA(() => db.court.count())).toBe(1);
  });
});

describe('8. The Firm table', () => {
  it('A sees only itself and cannot read or change B', async () => {
    await asA(async () => {
      expect((await db.firm.findMany()).map((f) => f.id)).toEqual([A.firm.id]);
      expect(await db.firm.findUnique({ where: { id: B.firm.id } })).toBeNull();
      expect(await db.firm.findUnique({ where: { slug: B.firm.slug } })).toBeNull();
      expect(
        (await db.firm.updateMany({ where: { id: B.firm.id }, data: { name: 'Hacked' } })).count,
      ).toBe(0);
      await expect(
        db.firm.update({ where: { id: B.firm.id }, data: { name: 'Hacked' } }),
      ).rejects.toThrow();
      await expect(db.firm.delete({ where: { id: A.firm.id } })).rejects.toThrow(/not allowed/);
      await expect(
        db.firm.create({
          data: {
            name: 'x',
            slug: 'x-new',
            email: 'x@x.ng',
            signupType: 'SOLO',
            trialEndsAt: new Date(),
          },
        }),
      ).rejects.toThrow(/not allowed/);
    });
    expect((await unscoped.firm.findUniqueOrThrow({ where: { id: B.firm.id } })).name).toBe(
      B.firm.name,
    );
  });
});

describe('9. No active firm, no data', () => {
  it('scoped queries outside a firm context throw', async () => {
    expect(RequestContextStore.firmId()).toBeUndefined();
    await expect(db.client.findMany()).rejects.toThrow(/needs an active firm/);
    await expect(db.firm.findMany()).rejects.toThrow(/needs an active firm/);
  });
});

describe('10. Concurrent requests keep their own firm', () => {
  it('50 interleaved A and B tasks each see only their own rows', async () => {
    const tasks = Array.from({ length: 50 }, (_, i) => {
      const fixture = i % 2 === 0 ? A : B;
      return runAsFirm(fixture.firm, async () => {
        await new Promise((r) => setTimeout(r, Math.random() * 10));
        const cases = await db.case.findMany();
        await new Promise((r) => setTimeout(r, Math.random() * 10));
        const clients = await db.client.findMany();
        return [...cases, ...clients].every((row) => row.firmId === fixture.firm.id);
      });
    });
    expect(await Promise.all(tasks)).toEqual(Array(50).fill(true));
  });

  it('a query returned unawaited from runAsFirm still runs as that firm', async () => {
    const rows = await asB(() => db.client.findMany());
    expect(rows.every((r) => r.firmId === B.firm.id)).toBe(true);
  });
});

describe('11. Nested creates inherit the parent’s firm', () => {
  it('a hearing created through its case belongs to firm A', async () => {
    const updated = await asA(() =>
      db.case.update({
        where: { id: A.case.id },
        data: {
          hearings: {
            create: {
              date: new Date('2027-02-01'),
              startsAt: new Date('2027-02-01T08:00:00Z'),
              purpose: 'RULING',
              createdByName: 'A Admin',
            },
          },
        },
        include: { hearings: true },
      }),
    );
    const nested = updated.hearings.find((h) => h.purpose === 'RULING')!;
    expect(nested.firmId).toBe(A.firm.id);
    await unscoped.hearing.delete({ where: { id: nested.id } });
  });
});

describe('12. The audit log is insert-only', () => {
  it('the scoped client refuses update and delete', async () => {
    await asA(async () => {
      await expect(db.auditLog.updateMany({ data: { action: 'x' } })).rejects.toThrow(
        /insert-only/,
      );
      await expect(db.auditLog.deleteMany()).rejects.toThrow(/insert-only/);
    });
  });

  it('the database refuses update, delete and truncate even for the unscoped client', async () => {
    await expect(unscoped.auditLog.updateMany({ data: { action: 'x' } })).rejects.toThrow(
      /insert-only/,
    );
    await expect(unscoped.auditLog.deleteMany()).rejects.toThrow(/insert-only/);
    await expect(unscoped.$executeRawUnsafe('TRUNCATE audit_logs CASCADE')).rejects.toThrow(
      /insert-only/,
    );
    expect(await unscoped.auditLog.count()).toBe(2);
  });

  it('inserts still work', async () => {
    const entry = await asA(() =>
      db.auditLog.create({
        data: { action: 'test', entity: 'Client', userName: 'A Admin' } as never,
      }),
    );
    expect(entry.firmId).toBe(A.firm.id);
  });
});
