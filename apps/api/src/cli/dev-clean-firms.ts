import 'dotenv/config';
import { assertDevOrTest } from '../config/dev-only.js';
import { env } from '../config/env.js';
import { createBaseClient } from '../prisma/prisma.factory.js';

/**
 * `pnpm --filter api dev:clean-firms [--keep slug,slug] [--yes]` (decided 29 Dec 2026): removes
 * every firm except the kept ones (default: the demo firm) from a development database, with all
 * their records, members who belong to no other firm, Enterprise enquiries from the public
 * pricing page (on a dev database these are all test sends), and the days of KPI history (refill
 * them with metrics:backfill). Without --yes it only counts. Development only: it skips the audit log's
 * insert-only triggers for its own transaction, which nothing else may do.
 */
async function main() {
  assertDevOrTest('a clean-out of test firms', env().NODE_ENV);
  const i = process.argv.indexOf('--keep');
  const keep = (i > 0 ? process.argv[i + 1]! : 'demo-chambers').split(',').filter(Boolean);
  const yes = process.argv.includes('--yes');
  const db = createBaseClient(env().DATABASE_URL);
  try {
    const all = await db.firm.findMany({ select: { id: true, slug: true } });
    const kept = all.filter((f) => keep.includes(f.slug));
    const gone = all.filter((f) => !keep.includes(f.slug)).map((f) => f.id);
    const dbName = new URL(env().DATABASE_URL).pathname.slice(1);
    console.log(
      `${dbName}: ${all.length} firms; keeping ${kept.map((f) => f.slug).join(', ') || 'none'}; removing ${gone.length}.`,
    );
    if (!yes) {
      const pe = await db.enterpriseEnquiry.count({ where: { firmId: null } });
      console.log(`Public Enterprise enquiries: ${pe}.`);
      console.log('Nothing changed. Run again with --yes to remove them.');
      return;
    }
    const publicEnquiries = await db.enterpriseEnquiry.count({ where: { firmId: null } });
    console.log(`Public Enterprise enquiries to remove: ${publicEnquiries}.`);
    if (!gone.length && !publicEnquiries) return;

    await db.$transaction(
      async (tx) => {
        // Development only: lets this transaction delete audit rows (insert-only triggers) and
        // skip foreign-key order. Orphans are swept below, so nothing is left dangling.
        await tx.$executeRawUnsafe(`set local session_replication_role = replica`);
        await tx.$executeRawUnsafe(
          `create temp table gone_firms (id uuid primary key) on commit drop`,
        );
        await tx.$executeRaw`insert into gone_firms select unnest(${gone}::uuid[])`;
        const withFirm = await tx.$queryRaw<{ t: string }[]>`
          select table_name as t from information_schema.columns
           where table_schema = 'public' and column_name = 'firm_id' and table_name <> 'firms'`;
        for (const { t } of withFirm)
          await tx.$executeRawUnsafe(
            `delete from "${t}" where firm_id in (select id from gone_firms)`,
          );
        await tx.$executeRawUnsafe(`delete from firms where id in (select id from gone_firms)`);
        // Members who now belong to no firm (the demo logins stay with the demo firm).
        await tx.$executeRawUnsafe(
          `delete from users u where not exists (select 1 from memberships m where m.user_id = u.id)`,
        );
        // Sweep rows whose parent is gone, following every foreign key, until none are left.
        const fks = await tx.$queryRaw<
          { child: string; cols: string[]; parent: string; pcols: string[] }[]
        >`
          select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent,
                 array(select a.attname from unnest(c.conkey) k join pg_attribute a
                        on a.attrelid = c.conrelid and a.attnum = k)::text[] as cols,
                 array(select a.attname from unnest(c.confkey) k join pg_attribute a
                        on a.attrelid = c.confrelid and a.attnum = k)::text[] as pcols
            from pg_constraint c join pg_namespace n on n.oid = c.connamespace
           where c.contype = 'f' and n.nspname = 'public'`;
        for (let round = 0; round < 10; round++) {
          let removed = 0;
          for (const fk of fks) {
            const notNull = fk.cols.map((c) => `x."${c}" is not null`).join(' and ');
            const match = fk.cols.map((c, k) => `p."${fk.pcols[k]}" = x."${c}"`).join(' and ');
            removed += await tx.$executeRawUnsafe(
              `delete from ${fk.child} x where ${notNull} and not exists (select 1 from ${fk.parent} p where ${match})`,
            );
          }
          if (!removed) break;
        }
        await tx.$executeRawUnsafe(`delete from enterprise_enquiries where firm_id is null`);
        await tx.$executeRawUnsafe(`delete from metric_snapshots`);
      },
      { timeout: 600_000 },
    );
    const left = await db.firm.count();
    console.log(
      `Removed ${gone.length} firms; ${left} left. KPI history cleared: run metrics:backfill to refill it.`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
