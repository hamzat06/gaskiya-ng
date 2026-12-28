import type { MyFirm } from '@gaskiya/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { openToMember } from './sessions.service.js';

/**
 * A person's firms: active memberships; closed firms only for their Admins. `signedIn` says
 * whether the session `familyId` is signed in to each one: the switcher lists those, and
 * "Add a firm" lists the rest with Sign in.
 */
export async function myFirms(
  prisma: PrismaService,
  userId: string,
  familyId: string | null | undefined,
): Promise<MyFirm[]> {
  // Unscoped on purpose: a person's own firms cross firms by design.
  const [rows, signedIn] = await Promise.all([
    prisma.unscoped.membership.findMany({
      where: { userId, ...openToMember },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        role: true,
        firm: {
          select: {
            id: true,
            name: true,
            slug: true,
            logoUrl: true,
            brandColour: true,
            closedAt: true,
            requireTwoStep: true,
          },
        },
      },
    }),
    familyId
      ? prisma.unscoped.sessionFirm.findMany({
          where: { familyId, userId },
          select: { firmId: true },
        })
      : Promise.resolve([]),
  ]);
  const ids = new Set(signedIn.map((s) => s.firmId));
  return rows.map((m) => ({
    firmId: m.firm.id,
    membershipId: m.id,
    name: m.firm.name,
    slug: m.firm.slug,
    role: m.role,
    logoUrl: m.firm.logoUrl,
    brandColour: m.firm.brandColour,
    closed: !!m.firm.closedAt,
    signedIn: ids.has(m.firm.id),
    twoStepRequired: m.firm.requireTwoStep,
  }));
}
