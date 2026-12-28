import type { MyFirm } from '@gaskiya/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { openToMember } from './sessions.service.js';

/** A person's firms for the switcher: active memberships; closed firms only for their Admins. */
export async function myFirms(prisma: PrismaService, userId: string): Promise<MyFirm[]> {
  // Unscoped on purpose: a person's own firms cross firms by design.
  const rows = await prisma.unscoped.membership.findMany({
    where: { userId, ...openToMember },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      role: true,
      firm: {
        select: { id: true, name: true, slug: true, logoUrl: true, brandColour: true, closedAt: true },
      },
    },
  });
  return rows.map((m) => ({
    firmId: m.firm.id,
    membershipId: m.id,
    name: m.firm.name,
    slug: m.firm.slug,
    role: m.role,
    logoUrl: m.firm.logoUrl,
    brandColour: m.firm.brandColour,
    closed: !!m.firm.closedAt,
  }));
}
