import 'dotenv/config';
import { createBaseClient } from '../src/prisma/prisma.factory.js';
import { COURTS } from './courts.data.js';

/**
 * Idempotent: safe to run on every deploy, production included. Only touches shared reference
 * data (courts), never firms or accounts: demo and test data live in seed-demo.ts, which refuses
 * outside development and test.
 */
async function main() {
  const prisma = createBaseClient(process.env.DATABASE_URL!);
  try {
    for (const c of COURTS) {
      await prisma.court.upsert({
        where: {
          courtType_state_division: {
            courtType: c.courtType,
            state: c.state,
            division: c.division,
          },
        },
        update: { name: c.name },
        create: c,
      });
    }
    const counts = await prisma.court.groupBy({
      by: ['state', 'courtType'],
      _count: { _all: true },
      orderBy: [{ state: 'asc' }, { courtType: 'asc' }],
    });
    console.log(`Seeded ${COURTS.length} courts`);
    for (const g of counts)
      console.log(`  ${g.state.padEnd(7)} ${g.courtType.padEnd(19)} ${g._count._all}`);
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
