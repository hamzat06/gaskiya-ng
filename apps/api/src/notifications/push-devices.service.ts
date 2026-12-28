import { Injectable } from '@nestjs/common';
import { type PushStatus, type PushSubscribeBody, PUSH_TEST } from '@gaskiya/shared';
import { currentMember } from '../common/context/current-member.js';
import { RequestContextStore } from '../common/context/request-context.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { describeDevice } from '../users/device.js';
import { allowedEndpoint, pushAvailable, PushService } from './push.service.js';

/**
 * Settings → Notifications → "Push (this device)" (decided 28 Dec 2026). Each person manages
 * only their own devices, for the firm whose address they're on. Free on every plan.
 */
@Injectable()
export class PushDevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  async status(): Promise<PushStatus> {
    const me = currentMember();
    const family = RequestContextStore.get()?.sessionId ?? null;
    const [devices, pref] = await Promise.all([
      this.prisma.db.pushSubscription.findMany({
        where: { userId: me.userId, revokedAt: null },
        orderBy: { createdAt: 'desc' },
        select: { id: true, deviceLabel: true, createdAt: true, lastUsedAt: true, familyId: true },
      }),
      this.prisma.db.notificationPreference.findFirst({
        where: { membershipId: me.membershipId },
        select: { showCaseNames: true },
      }),
    ]);
    const available = pushAvailable();
    return {
      available,
      publicKey: available ? env().WEB_PUSH_PUBLIC_KEY! : null,
      devices: devices.map((d) => ({
        id: d.id,
        label: d.deviceLabel,
        createdAt: d.createdAt.toISOString(),
        lastUsedAt: d.lastUsedAt?.toISOString() ?? null,
        thisDevice: !!family && d.familyId === family,
      })),
      showCaseNames: pref?.showCaseNames ?? false,
    };
  }

  /**
   * "Turn on for this device": the browser's subscription, tied to this person, this firm and
   * this browser session. Subscribing again from the same browser updates the same row.
   */
  async subscribe(body: PushSubscribeBody): Promise<PushStatus> {
    const me = currentMember();
    const ctx = RequestContextStore.get();
    if (!pushAvailable())
      throw new AppError('CONFLICT', 409, 'Push notifications aren’t switched on yet.');
    if (!ctx?.sessionId) throw Errors.unauthenticated();
    if (!allowedEndpoint(body.endpoint))
      throw Errors.validation({
        endpoint: [
          'This browser’s push service isn’t supported. Try Chrome, Edge, Firefox or Safari.',
        ],
      });
    const data = {
      userId: me.userId,
      familyId: ctx.sessionId,
      deviceLabel: describeDevice(ctx.userAgent),
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      revokedAt: null,
    };
    // A browser's push address belongs to one web address, so to one firm. Another firm's row
    // with this address can't be taken over from here.
    const taken = await this.prisma.unscoped.pushSubscription.findUnique({
      where: { endpoint: body.endpoint },
      select: { id: true, firmId: true },
    });
    if (taken && taken.firmId !== me.firmId)
      throw Errors.conflict('This device is set up for another firm.');
    if (taken) await this.prisma.db.pushSubscription.updateMany({ where: { id: taken.id }, data });
    else
      await this.prisma.db.pushSubscription.create({
        data: { ...data, firmId: me.firmId, endpoint: body.endpoint },
      });
    return this.status();
  }

  /** Remove one of your own devices. Someone else's is "not found". */
  async remove(id: string): Promise<PushStatus> {
    const me = currentMember();
    const { count } = await this.prisma.db.pushSubscription.updateMany({
      where: { id, userId: me.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (!count) throw Errors.notFound();
    return this.status();
  }

  async setShowCaseNames(showCaseNames: boolean): Promise<PushStatus> {
    const me = currentMember();
    await this.prisma.db.notificationPreference.upsert({
      where: { membershipId: me.membershipId },
      create: { membershipId: me.membershipId, firmId: me.firmId, showCaseNames },
      update: { showCaseNames },
    });
    return this.status();
  }

  /** "Send a test": to this person's devices for this firm. False when none is live. */
  async test(): Promise<{ sent: number }> {
    const me = currentMember();
    const r = await this.push.sendToMember({
      userId: me.userId,
      firmId: me.firmId,
      template: 'push.test',
      payload: { ...PUSH_TEST, tag: `test-${Date.now()}` },
    });
    return { sent: r.sent };
  }
}
