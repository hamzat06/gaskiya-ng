import { randomBytes } from 'node:crypto';
import { auditFirm, changedFields } from '../audit/audit.js';
import { Injectable, Logger } from '@nestjs/common';
import {
  type FirmProfile,
  MAX_LOGO_BYTES,
  type OnboardingResponse,
  type OnboardingStepKey,
  type UpdateFirmBody,
} from '@gaskiya/shared';
import { clearUpload, recordUpload } from '../storage/pending-uploads.js';
import { fileTypeFromBuffer } from 'file-type';
import type { z } from 'zod';
import { currentMember } from '../common/context/current-member.js';
import { AppError } from '../common/http/app-error.js';
import { firmUrl } from '../common/urls.js';
import { EmailService } from '../notifications/email.service.js';
import { twoStepRequiredTemplate } from '../notifications/email.templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { toPngLogo } from './logo-image.js';

const LOGO_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

/**
 * `/logos/{firmId}/{version}.png`: a new version on every upload, so it can be cached forever.
 * Uploads are converted to PNG; jpg and webp only match logos stored before that, until the
 * one-off conversion job has run.
 */
export const LOGO_PATH = /^\/logos\/([0-9a-f-]{36})\/([0-9a-f]{12})\.(png|jpg|webp)$/;
export const logoKey = (firmId: string, file: string) => `${firmId}/branding/${file}`;

export interface LogoFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

/** Settings → Firm (Admins) and the onboarding checklist. */
@Injectable()
export class FirmSettingsService {
  private readonly logger = new Logger(FirmSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly email: EmailService,
  ) {}

  async profile(): Promise<FirmProfile> {
    const f = await this.prisma.db.firm.findFirstOrThrow({});
    return {
      name: f.name,
      slug: f.slug,
      email: f.email,
      phone: f.phone,
      nbaNumber: f.nbaNumber,
      address: f.address,
      city: f.city,
      state: f.state,
      logoUrl: f.logoUrl,
      brandColour: f.brandColour,
    };
  }

  async requireTwoStep(required: boolean): Promise<void> {
    const me = currentMember();
    if (required) {
      const user = await this.prisma.unscoped.user.findUniqueOrThrow({
        where: { id: me.userId },
        select: { totpEnabledAt: true },
      });
      if (!user.totpEnabledAt) {
        throw new AppError(
          'CONFLICT',
          409,
          'Turn on two-step login for your own account first, in Settings → Your account.',
        );
      }
    }
    const before = await this.prisma.db.firm.findFirstOrThrow({
      select: { requireTwoStep: true, name: true, slug: true },
    });
    await this.prisma.db.$transaction(async (tx) => {
      await tx.firm.update({ where: { id: me.firmId }, data: { requireTwoStep: required } });
      if (required !== before.requireTwoStep)
        await auditFirm(tx, {
          action: required ? 'firm.two_step_required' : 'firm.two_step_not_required',
          entity: 'firm',
          entityId: me.firmId,
        });
    });
    if (required && !before.requireTwoStep) await this.askToSetUp(before, me.userName);
  }

  /** Turned on just now: everyone active without two-step yet is asked to set it up. */
  private async askToSetUp(firm: { name: string; slug: string }, adminName: string) {
    const people = await this.prisma.db.membership.findMany({
      where: {
        status: 'ACTIVE',
        user: { status: 'ACTIVE', totpEnabledAt: null, emailVerifiedAt: { not: null } },
      },
      select: { user: { select: { email: true, fullName: true } } },
    });
    for (const p of people) {
      if (!p.user.email) continue;
      this.email.sendInBackground({
        to: p.user.email,
        email: twoStepRequiredTemplate({
          name: p.user.fullName,
          firmName: firm.name,
          adminName,
          setupUrl: firmUrl(firm.slug, '/settings/account'),
        }),
      });
    }
  }

  /** The web address (slug) never changes here (decision 6, 2 Jan). */
  async update(body: z.output<typeof UpdateFirmBody>): Promise<FirmProfile> {
    const me = currentMember();
    await this.prisma.db.$transaction(async (tx) => {
      const before = await tx.firm.findFirstOrThrow();
      await tx.firm.update({ where: { id: me.firmId }, data: body });
      const fields = changedFields(before, body);
      if (fields.length)
        await auditFirm(tx, {
          action: 'firm.updated',
          entity: 'firm',
          entityId: me.firmId,
          changes: { fields },
        });
    });
    return this.profile();
  }

  async setLogo(file: LogoFile | undefined): Promise<FirmProfile> {
    const me = currentMember();
    if (!file?.size) throw logoError('Choose an image to upload.');
    if (file.size > MAX_LOGO_BYTES) throw logoError('Logos can be up to 1 MB.', 413);
    // By content, not name. SVG is refused: it can carry scripts (decision 4, 2 Jan).
    const kind = await fileTypeFromBuffer(file.buffer);
    const ext = kind ? LOGO_TYPES[kind.mime] : undefined;
    if (!kind || !ext) throw logoError('Use a PNG, JPG or WebP image.');

    let png: Buffer;
    try {
      png = await toPngLogo(file.buffer);
    } catch {
      throw logoError('That image couldn’t be read. Try saving it again as a PNG or JPG.');
    }
    const name = `${randomBytes(6).toString('hex')}.png`;
    const key = logoKey(me.firmId, name);
    await recordUpload(this.prisma.db, me.firmId, key, 'LOGO');
    await this.storage.put(key, png, 'image/png');
    const old = await this.prisma.db.firm.findFirstOrThrow({ select: { logoUrl: true } });
    await this.prisma.db.$transaction(async (tx) => {
      await tx.firm.update({
        where: { id: me.firmId },
        data: { logoUrl: `/logos/${me.firmId}/${name}` },
      });
      await clearUpload(tx, key);
      await auditFirm(tx, { action: 'firm.logo_changed', entity: 'firm', entityId: me.firmId });
    });
    await this.removeStored(old.logoUrl);
    return this.profile();
  }

  async removeLogo(): Promise<FirmProfile> {
    const me = currentMember();
    const old = await this.prisma.db.firm.findFirstOrThrow({ select: { logoUrl: true } });
    await this.prisma.db.$transaction(async (tx) => {
      await tx.firm.update({ where: { id: me.firmId }, data: { logoUrl: null } });
      if (old.logoUrl)
        await auditFirm(tx, { action: 'firm.logo_removed', entity: 'firm', entityId: me.firmId });
    });
    await this.removeStored(old.logoUrl);
    return this.profile();
  }

  private async removeStored(url: string | null) {
    const m = url ? LOGO_PATH.exec(url) : null;
    if (m) await this.storage.deleteOrRetry(logoKey(m[1]!, `${m[2]}.${m[3]}`));
  }

  /**
   * One-off (queued at start-up, safe to run again): converts logos stored before uploads became
   * PNG. Unscoped on purpose: a system job across firms. A logo changed meanwhile is left alone.
   */
  async convertOldLogos(): Promise<number> {
    const firms = await this.prisma.unscoped.firm.findMany({
      where: { purgedAt: null, logoUrl: { not: null }, NOT: { logoUrl: { endsWith: '.png' } } },
      select: { id: true, logoUrl: true },
    });
    let done = 0;
    for (const f of firms) {
      const m = LOGO_PATH.exec(f.logoUrl!);
      if (!m || m[1] !== f.id) continue;
      try {
        const png = await toPngLogo(await this.storage.get(logoKey(f.id, `${m[2]}.${m[3]}`)));
        const name = `${randomBytes(6).toString('hex')}.png`;
        await this.storage.put(logoKey(f.id, name), png, 'image/png');
        const { count } = await this.prisma.unscoped.firm.updateMany({
          where: { id: f.id, logoUrl: f.logoUrl },
          data: { logoUrl: `/logos/${f.id}/${name}` },
        });
        if (count) {
          await this.removeStored(f.logoUrl);
          done++;
        } else await this.storage.delete(logoKey(f.id, name));
      } catch (e) {
        this.logger.warn(`logo for firm ${f.id} not converted: ${(e as Error).message}`);
      }
    }
    if (done) this.logger.log(`logos: ${done} converted to PNG`);
    return done;
  }

  /** Reads a logo for the public route. Null unless it is the firm's current logo. */
  async readLogo(path: string): Promise<{ body: Buffer; mime: string } | null> {
    const m = LOGO_PATH.exec(path);
    if (!m) return null;
    // Unscoped: the public logo route has no signed-in firm. The path must be the live logo.
    const firm = await this.prisma.unscoped.firm.findFirst({
      where: { id: m[1]!, logoUrl: path },
      select: { id: true },
    });
    if (!firm) return null;
    const ext = m[3]!;
    const mime = Object.entries(LOGO_TYPES).find(([, e]) => e === ext)![0];
    return { body: await this.storage.get(logoKey(m[1]!, `${m[2]}.${ext}`)), mime };
  }

  /**
   * SPEC "Onboarding". Worked out from the firm's real data, so the checklist can't drift from it.
   * Finishing every step completes onboarding too (decision 3, 2 Jan).
   */
  async onboarding(): Promise<OnboardingResponse> {
    const me = currentMember();
    const [firm, clients, cases, hearings, invites, members, mine] = await Promise.all([
      this.prisma.db.firm.findFirstOrThrow({
        select: { onboardingCompleted: true, signupType: true },
      }),
      this.prisma.db.client.count({ take: 1 }),
      this.prisma.db.case.count({ take: 1 }),
      this.prisma.db.hearing.count({ take: 1 }),
      this.prisma.db.invite.count({ take: 1 }),
      this.prisma.db.membership.count({ take: 2 }),
      this.prisma.db.membership.findFirstOrThrow({
        where: { id: me.membershipId },
        select: { notificationsReviewedAt: true },
      }),
    ]);
    const steps: { key: OnboardingStepKey; done: boolean }[] = [
      { key: 'CLIENT', done: clients > 0 },
      { key: 'CASE', done: cases > 0 },
      { key: 'HEARING', done: hearings > 0 },
      ...(firm.signupType === 'FIRM'
        ? [{ key: 'INVITE' as const, done: invites > 0 || members > 1 }]
        : []),
      { key: 'NOTIFICATIONS', done: !!mine.notificationsReviewedAt },
    ];
    let completed = firm.onboardingCompleted;
    if (!completed && steps.every((s) => s.done)) {
      await this.complete();
      completed = true;
    }
    return { completed, steps };
  }

  async complete(): Promise<void> {
    const me = currentMember();
    await this.prisma.db.firm.update({
      where: { id: me.firmId },
      data: { onboardingCompleted: true },
    });
  }
}

const logoError = (message: string, status = 400) =>
  new AppError('VALIDATION', status, message, { file: [message] });
