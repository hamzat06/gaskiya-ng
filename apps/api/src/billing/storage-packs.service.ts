import { randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import {
  type BillingInterval,
  formatBytes,
  formatDate,
  formatNaira,
  GRACE_DAYS,
  MAX_PACK_BYTES,
  packCancelText,
  packPriceKobo,
  PLANS,
  STORAGE_PACKS,
  type StoragePackItem,
  type StoragePackSize,
  type StoragePacksResponse,
} from '@gaskiya/shared';
import { currentMember } from '../common/context/current-member.js';
import { RequestContextStore } from '../common/context/request-context.js';
import { AppError, Errors } from '../common/http/app-error.js';
import {
  countingPacks,
  limitWithPacks,
  packBytesWhere,
  packCounts,
  packsStillCounting,
  rearmStorageWarning,
  usedBytes,
} from '../documents/storage-limits.js';
import { EmailService } from '../notifications/email.service.js';
import {
  type RenderedEmail,
  storagePackBoughtTemplate,
  storagePackEndedTemplate,
  storagePackFailedTemplate,
} from '../notifications/email.templates.js';
import { lockFirm, type ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { addInterval } from './billing-state.js';
import { BillingService } from './billing.service.js';
import { PaymentsService } from './payments.service.js';
import { isLive, type ProviderSubscription } from './payments.types.js';

const DAY = 86_400_000;
/** A purchase left half done (a crash between the charge and saving it) is finished after this. */
const STALE_PENDING_MS = 30 * 60_000;
/** A purchase Paystack still can't confirm after this was never charged: dropped. */
const PENDING_GIVE_UP_MS = 2 * DAY;
/** Packs a firm still holds (they count, or will until their date): towards the 1 TB cap. */
const HELD = ['PENDING', 'ACTIVE', 'NON_RENEWING', 'PAST_DUE'] as const;

const packRef = () => `gsk_pk_${randomBytes(10).toString('hex')}`;
const priceText = (size: StoragePackSize, interval: BillingInterval) =>
  `${formatNaira(packPriceKobo(size, interval))} ${interval === 'MONTHLY' ? 'a month' : 'a year'}`;
const cardText = (brand: string | null, last4: string | null) =>
  last4
    ? `${brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : 'Card'} ending ${last4}`
    : null;

type PackRow = NonNullable<Awaited<ReturnType<PrismaService['db']['storagePack']['findFirst']>>>;

/**
 * Storage packs (SPEC "Storage packs", decided 29 Dec 2026): +25 GB or +100 GB on top of the
 * plan, up to 1 TB per firm. Each pack is paid with the plan's saved card and has its own Paystack
 * subscription, billed from the day it was bought, never discounted. A pack counts while it is
 * paid up (storage-limits.ts countingPacks), so uploads, Settings → Storage, the warnings, the
 * plan dialog and the console all follow it.
 *
 * Runs in a firm context (request or runAsFirm), like BillingService.
 */
@Injectable()
export class StoragePacksService {
  private readonly logger = new Logger(StoragePacksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly billing: BillingService,
    private readonly email: EmailService,
  ) {
    billing.setPackGuard((firmId, live, shared) => this.guard(firmId, live, shared));
  }

  private get driver() {
    return this.payments.driver;
  }

  // ───────────── reading ─────────────

  async list(now = new Date()): Promise<StoragePacksResponse> {
    const { firm, sub } = await this.billing.load();
    const [rows, used] = await Promise.all([
      this.prisma.db.storagePack.findMany({
        where: { status: { not: 'PENDING' } },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      usedBytes(this.prisma.db),
    ]);
    const packBytes = await packBytesWhere(this.prisma.db, firm.id, countingPacks(now));
    const held = await this.heldBytes(this.prisma.db);
    const planBytes =
      firm.subscriptionStatus === 'TRIAL' || !firm.plan ? null : PLANS[firm.plan].storageBytes;
    return {
      packs: rows.map((r) => this.item(r, now)),
      usedBytes: used,
      planBytes,
      packBytes,
      limitBytes: limitWithPacks(firm.plan, firm.subscriptionStatus, packBytes),
      maxPackBytes: MAX_PACK_BYTES,
      packBytesLeft: Math.max(0, MAX_PACK_BYTES - held),
      cannotBuy: this.cannotBuy(firm, sub),
      card: sub ? cardText(sub.cardBrand, sub.cardLast4) : null,
    };
  }

  private item(r: PackRow, now: Date): StoragePackItem {
    return {
      id: r.id,
      size: r.size,
      interval: r.interval,
      status: r.status,
      bytes: STORAGE_PACKS[r.size].bytes,
      priceKobo: packPriceKobo(r.size, r.interval),
      paidUntil: r.paidUntil?.toISOString() ?? null,
      graceUntil: r.graceUntil?.toISOString() ?? null,
      counts: packCounts(r, now),
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
    };
  }

  /** Why the firm can't buy a pack now, in words; null when it can. */
  private cannotBuy(
    firm: Awaited<ReturnType<BillingService['load']>>['firm'],
    sub: Awaited<ReturnType<BillingService['load']>>['sub'],
  ): string | null {
    if (firm.plan === 'ENTERPRISE') return 'Enterprise has unlimited storage.';
    if (this.driver.name === 'off') return 'Paying online opens soon. Your trial includes 25 GB.';
    switch (firm.subscriptionStatus) {
      case 'TRIAL':
        return 'Storage packs can be added once you pay for a plan. Your trial includes 25 GB.';
      case 'GRACE':
        return 'Your last plan payment didn’t go through. Update your card in Billing first.';
      case 'CANCELLED':
        return 'Your plan is set to end. Resume it in Billing to add storage packs.';
      case 'EXPIRED':
        return 'Choose a plan in Billing first.';
      default:
    }
    if (!sub?.authorizationCode || !sub.paystackCustomerCode || !sub.billingEmail)
      return 'Storage packs are paid with your plan’s card. Add a card in Billing first.';
    return null;
  }

  /** Bytes of packs the firm still holds, for the 1 TB cap. */
  private async heldBytes(db: Pick<ScopedTx, 'storagePack'>): Promise<number> {
    const rows = await db.storagePack.findMany({
      where: { status: { in: [...HELD] } },
      select: { size: true },
    });
    return rows.reduce((n, r) => n + STORAGE_PACKS[r.size].bytes, 0);
  }

  // ───────────── buying ─────────────

  /**
   * Charges the plan's card for the first period now, then starts the pack's own Paystack
   * subscription from its paid-until date. Holds the firm's renewal lease throughout, so the
   * renewal guard never sees a pack subscription that isn't on record yet.
   */
  async buy(size: StoragePackSize, interval: BillingInterval): Promise<StoragePackItem> {
    const me = currentMember();
    return this.billing.withRenewalLock(async () => {
      const { firm, sub } = await this.billing.load();
      const why = this.cannotBuy(firm, sub);
      if (why) throw new AppError('PACK_UNAVAILABLE', 409, why);
      const s = sub!;
      const amountKobo = packPriceKobo(size, interval);
      const reference = packRef();

      // The cap is checked under the firm lock, so two purchases at once can't pass it together.
      const pack = await this.prisma.db.$transaction(async (tx) => {
        await lockFirm(tx, firm.id);
        if ((await this.heldBytes(tx)) + STORAGE_PACKS[size].bytes > MAX_PACK_BYTES)
          throw new AppError(
            'PACK_LIMIT',
            409,
            `Storage packs can add up to ${formatBytes(MAX_PACK_BYTES).replace('1000 GB', '1 TB')} per firm. For more, talk to us about Enterprise.`,
          );
        return tx.storagePack.create({
          data: {
            firmId: firm.id,
            size,
            interval,
            reference,
            createdById: me.userId,
            createdByName: me.userName,
          },
        });
      });

      const charged = await this.driver.chargeCard({
        email: s.billingEmail!,
        authorizationCode: s.authorizationCode!,
        amountKobo,
        reference,
        metadata: { firm_id: firm.id, reference, pack: size, interval },
      });
      if (charged !== 'success') {
        await this.prisma.db.storagePack.update({
          where: { id: pack.id },
          data: { status: 'ENDED', endedAt: new Date() },
        });
        this.payments.record(`storage pack ${size} ${interval}`, 'FAILED', { reference });
        throw new AppError(
          'PAYMENT_FAILED',
          402,
          'Your card was declined, so nothing was added. Update your card in Billing, or try again.',
        );
      }
      const done = await this.activate(pack, amountKobo);
      return this.item(done, new Date());
    });
  }

  /**
   * After the first charge. The renewal (its own Paystack subscription on the plan's card, first
   * charge on the paid-until date) is created while the row is still PENDING, so a crash after
   * Paystack creates it leaves a PENDING row the renewal guard can link it to. Then the pack
   * counts from its purchase to its paid-until date. Safe to run twice (a stale purchase finished
   * by the daily check; a renewal the guard already linked is kept, never made again).
   */
  private async activate(pack: PackRow, amountKobo: number): Promise<PackRow> {
    const { firm, sub } = await this.billing.load();
    // Paid at the purchase: a half-done one finished later keeps its own dates.
    const paidUntil = addInterval(pack.createdAt, pack.interval);
    let renews = !!pack.paystackSubscriptionCode;
    if (!renews) {
      try {
        const planCode = await this.driver.packPlanCode({
          size: pack.size,
          interval: pack.interval,
        });
        const created = await this.driver.createSubscription({
          customerCode: sub!.paystackCustomerCode!,
          planCode,
          authorizationCode: sub!.authorizationCode!,
          startDate: paidUntil,
        });
        await this.prisma.db.storagePack.updateMany({
          where: { id: pack.id, status: 'PENDING' },
          data: {
            paystackSubscriptionCode: created.code,
            paystackEmailToken: created.emailToken,
            paystackPlanCode: planCode,
          },
        });
        renews = true;
      } catch (e) {
        // Paid, but it won't renew: it counts until its date, and the firm can buy another.
        this.logger.error(
          `pack renewal setup failed for ${pack.reference}: ${(e as Error).message}`,
        );
        Sentry.captureException(e, { tags: { area: 'billing', step: 'pack-renewal-setup' } });
      }
    }
    const claimed = await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firm.id);
      const n = await tx.storagePack.updateMany({
        where: { id: pack.id, status: 'PENDING' },
        data: { status: renews ? 'ACTIVE' : 'NON_RENEWING', paidUntil },
      });
      if (!n.count) return false;
      await tx.subscriptionPayment.createMany({
        data: {
          firmId: firm.id,
          key: pack.reference,
          kind: 'PACK_NEW',
          plan: null,
          packSize: pack.size,
          interval: pack.interval,
          amountKobo: BigInt(amountKobo),
          reference: pack.reference,
          cardBrand: sub?.cardBrand ?? null,
          cardLast4: sub?.cardLast4 ?? null,
          paidById: pack.createdById,
          paidByName: pack.createdByName,
          paidAt: pack.createdAt,
        },
        skipDuplicates: true,
      });
      await this.audit(tx, 'billing.pack_bought', pack, {
        size: pack.size,
        interval: pack.interval,
        amount: formatNaira(amountKobo),
        reference: pack.reference,
        until: paidUntil.toISOString(),
        renews,
      });
      // More room: a lower warning level applies again.
      await rearmStorageWarning(tx);
      return true;
    });
    if (!claimed) return this.prisma.db.storagePack.findUniqueOrThrow({ where: { id: pack.id } });

    this.payments.record(`storage pack ${pack.reference}`, 'PAID', {
      reference: pack.reference,
      size: pack.size,
      interval: pack.interval,
      renews,
    });
    await this.tellAdmins(
      (a) =>
        storagePackBoughtTemplate({
          name: a.name,
          firmName: firm.name,
          pack: STORAGE_PACKS[pack.size].label,
          price: priceText(pack.size, pack.interval),
          renewsOn: formatDate(paidUntil),
          byName: pack.createdByName ?? 'An Admin',
          storageUrl: this.billing.firmUrl(firm.slug, '/settings/storage'),
        }),
      `pack-bought:${pack.id}`,
    );
    return this.prisma.db.storagePack.findUniqueOrThrow({ where: { id: pack.id } });
  }

  // ───────────── stopping ─────────────

  /**
   * Stop renewing: the pack counts until its paid-until date, then ends. Refused when the firm
   * would then be over its limit (the same check as a smaller plan): free space first.
   */
  async cancel(id: string, now = new Date()): Promise<StoragePackItem> {
    return this.billing.withRenewalLock(async () => {
      const pack = await this.prisma.db.storagePack.findFirst({ where: { id } });
      if (!pack || pack.status === 'PENDING') throw Errors.notFound();
      if (pack.status !== 'ACTIVE' && pack.status !== 'PAST_DUE')
        throw Errors.conflict('This pack isn’t renewing.');
      const at = pack.paidUntil && pack.paidUntil > now ? pack.paidUntil : now;
      const without = await this.limitWithout(pack, at, now);
      const used = await usedBytes(this.prisma.db);
      if (without !== null && used > without)
        throw new AppError('STORAGE_LIMIT', 409, packCancelText(used, without));
      if (pack.paystackSubscriptionCode && pack.paystackEmailToken)
        await this.driver.disableSubscription({
          code: pack.paystackSubscriptionCode,
          emailToken: pack.paystackEmailToken,
        });
      const updated = await this.prisma.db.$transaction(async (tx) => {
        const u = await tx.storagePack.update({
          where: { id: pack.id },
          data: {
            // A pack in grace stays in grace (counts until it ends); a paid one until its date.
            status: pack.status === 'PAST_DUE' ? 'PAST_DUE' : 'NON_RENEWING',
            paystackSubscriptionCode: null,
            paystackEmailToken: null,
          },
        });
        await this.audit(tx, 'billing.pack_stopped', pack, {
          size: pack.size,
          until: (pack.status === 'PAST_DUE' ? pack.graceUntil : pack.paidUntil)?.toISOString(),
        });
        return u;
      });
      return this.item(updated, now);
    });
  }

  /**
   * The firm's limit at `at` without this pack: the plan then (a scheduled smaller plan if it
   * starts by then) plus the other packs still counting then. null = unlimited.
   */
  private async limitWithout(pack: PackRow, at: Date, now: Date): Promise<number | null> {
    const { firm, sub } = await this.billing.load();
    const planThen =
      sub?.pendingPlan && sub.currentPeriodEnd && sub.currentPeriodEnd <= at
        ? sub.pendingPlan
        : firm.plan;
    const others = await this.prisma.db.storagePack.findMany({
      where: { id: { not: pack.id }, ...packsStillCounting(at, now) },
      select: { size: true },
    });
    return limitWithPacks(
      planThen,
      firm.subscriptionStatus,
      others.reduce((n, o) => n + STORAGE_PACKS[o.size].bytes, 0),
    );
  }

  // ───────────── Paystack events (webhook and the daily check) ─────────────

  /**
   * A pack subscription was charged. Paystack's charge event names the plan, not the
   * subscription, so every pack of the firm on that plan is checked: one whose next payment date
   * moved past its paid-until date was renewed. Idempotent.
   */
  async renewed(planCode: string, charge: { reference?: string; amountKobo?: number } = {}) {
    const packs = await this.prisma.db.storagePack.findMany({
      where: {
        paystackPlanCode: planCode,
        paystackSubscriptionCode: { not: null },
        status: { in: ['ACTIVE', 'PAST_DUE'] },
      },
    });
    for (const p of packs) await this.renewIfCharged(p, new Date(), charge);
  }

  private async renewIfCharged(
    pack: PackRow,
    now: Date,
    charge: { reference?: string; amountKobo?: number } = {},
  ): Promise<boolean> {
    if (!pack.paystackSubscriptionCode || !pack.paidUntil) return false;
    const next = await this.driver.nextPaymentDate(pack.paystackSubscriptionCode);
    if (!next || next <= pack.paidUntil || next <= now) return false;
    const { sub } = await this.billing.load();
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, pack.firmId);
      await tx.storagePack.update({
        where: { id: pack.id },
        data: { status: 'ACTIVE', paidUntil: next, graceUntil: null },
      });
      // Keyed by the new date: the webhook and the daily check can't both add it.
      await tx.subscriptionPayment.createMany({
        data: {
          firmId: pack.firmId,
          key: `pack-renewal:${pack.id}:${next.toISOString()}`,
          kind: 'PACK_RENEWAL',
          plan: null,
          packSize: pack.size,
          interval: pack.interval,
          amountKobo: BigInt(charge.amountKobo ?? packPriceKobo(pack.size, pack.interval)),
          reference: charge.reference ?? null,
          cardBrand: sub?.cardBrand ?? null,
          cardLast4: sub?.cardLast4 ?? null,
          paidAt: now,
        },
        skipDuplicates: true,
      });
      await this.audit(tx, 'billing.pack_renewed', pack, { until: next.toISOString() });
    });
    return true;
  }

  /** A pack's renewal failed: it counts for GRACE_DAYS more, and the Admins are told. */
  async failed(code: string, now = new Date()) {
    const pack = await this.prisma.db.storagePack.findFirst({
      where: { paystackSubscriptionCode: code },
    });
    if (!pack || pack.status !== 'ACTIVE') return;
    await this.pastDue(pack, now);
  }

  private async pastDue(pack: PackRow, now: Date) {
    const graceUntil = new Date(now.getTime() + GRACE_DAYS * DAY);
    await this.prisma.db.$transaction(async (tx) => {
      await tx.storagePack.update({
        where: { id: pack.id },
        data: { status: 'PAST_DUE', graceUntil },
      });
      await this.audit(tx, 'billing.pack_payment_failed', pack, {
        graceUntil: graceUntil.toISOString(),
      });
    });
    const { firm } = await this.billing.load();
    await this.tellAdmins(
      (a) =>
        storagePackFailedTemplate({
          name: a.name,
          firmName: firm.name,
          pack: STORAGE_PACKS[pack.size].label,
          graceUntil: formatDate(graceUntil),
          billingUrl: this.billing.firmUrl(firm.slug, '/settings/billing'),
          storageUrl: this.billing.firmUrl(firm.slug, '/settings/storage'),
        }),
      `pack-failed:${pack.id}:${pack.paidUntil?.toISOString()}`,
    );
  }

  /** Paystack stopped a pack's subscription: no more renewals; it counts until its date. */
  async stopped(code: string) {
    const pack = await this.prisma.db.storagePack.findFirst({
      where: { paystackSubscriptionCode: code },
    });
    if (!pack) return;
    await this.prisma.db.$transaction(async (tx) => {
      await tx.storagePack.update({
        where: { id: pack.id },
        data: {
          status: pack.status === 'PAST_DUE' ? 'PAST_DUE' : 'NON_RENEWING',
          paystackSubscriptionCode: null,
          paystackEmailToken: null,
        },
      });
      await this.audit(tx, 'billing.pack_stopped', pack, { by: 'paystack' });
    });
  }

  /**
   * The daily pack check, per firm (BillingProcessor.daily). Finishes a purchase left half done,
   * renews packs Paystack charged (a missed webhook), marks unpaid ones past due, ends packs past
   * their date or grace, and stops renewals on Enterprise (storage is unlimited there).
   */
  async daily(now = new Date()): Promise<{ ended: number; renewed: number }> {
    const { firm } = await this.billing.load();
    const packs = await this.prisma.db.storagePack.findMany({
      where: { status: { in: [...HELD] } },
    });
    let ended = 0;
    let renewed = 0;
    for (const p of packs) {
      if (p.status === 'PENDING') {
        if (now.getTime() - p.createdAt.getTime() < STALE_PENDING_MS) continue;
        // Charged before a crash? Finish it. Not charged (or Paystack still can't say after two
        // days: an unknown reference): it never started, and a renewal linked to it is stopped.
        const charge = await this.driver.verify(p.reference).catch(() => null);
        if (charge?.status === 'success') await this.activate(p, charge.amountKobo);
        else if (
          charge?.status === 'failed' ||
          now.getTime() - p.createdAt.getTime() >= PENDING_GIVE_UP_MS
        ) {
          if (p.paystackSubscriptionCode && p.paystackEmailToken)
            await this.driver.disableSubscription({
              code: p.paystackSubscriptionCode,
              emailToken: p.paystackEmailToken,
            });
          await this.prisma.db.storagePack.update({
            where: { id: p.id },
            data: {
              status: 'ENDED',
              endedAt: now,
              paystackSubscriptionCode: null,
              paystackEmailToken: null,
            },
          });
        }
        continue;
      }
      // Enterprise has unlimited storage; an expired firm is read-only and pays for nothing. Either
      // way packs stop renewing; a paid one still counts until its date.
      const stopWhy =
        firm.plan === 'ENTERPRISE'
          ? 'enterprise'
          : firm.subscriptionStatus === 'EXPIRED'
            ? 'expired'
            : null;
      if (stopWhy && (p.status === 'ACTIVE' || p.status === 'PAST_DUE')) {
        await this.stopRenewing(p, stopWhy);
        continue;
      }
      if (p.status === 'ACTIVE' && p.paidUntil && p.paidUntil <= now) {
        if (await this.renewIfCharged(p, now)) {
          renewed++;
          continue;
        }
        // Not charged a day after its date: past due (the grace starts now).
        if (now.getTime() - p.paidUntil.getTime() >= DAY) await this.pastDue(p, now);
        continue;
      }
      const over =
        (p.status === 'NON_RENEWING' && p.paidUntil && p.paidUntil <= now) ||
        (p.status === 'PAST_DUE' && p.graceUntil && p.graceUntil <= now);
      if (over) {
        if (p.status === 'PAST_DUE' && p.paystackSubscriptionCode && p.paystackEmailToken)
          await this.driver
            .disableSubscription({
              code: p.paystackSubscriptionCode,
              emailToken: p.paystackEmailToken,
            })
            .catch((e: Error) => this.logger.error(`pack disable failed: ${e.message}`));
        await this.end(p, now);
        ended++;
      }
    }
    return { ended, renewed };
  }

  private async stopRenewing(p: PackRow, by: 'enterprise' | 'expired') {
    if (p.paystackSubscriptionCode && p.paystackEmailToken)
      await this.driver.disableSubscription({
        code: p.paystackSubscriptionCode,
        emailToken: p.paystackEmailToken,
      });
    await this.prisma.db.$transaction(async (tx) => {
      await tx.storagePack.update({
        where: { id: p.id },
        data: {
          status: p.status === 'PAST_DUE' ? 'PAST_DUE' : 'NON_RENEWING',
          paystackSubscriptionCode: null,
          paystackEmailToken: null,
        },
      });
      await this.audit(tx, 'billing.pack_stopped', p, { by });
    });
  }

  private async end(p: PackRow, now: Date) {
    await this.prisma.db.$transaction(async (tx) => {
      await tx.storagePack.update({
        where: { id: p.id },
        data: {
          status: 'ENDED',
          endedAt: now,
          paystackSubscriptionCode: null,
          paystackEmailToken: null,
        },
      });
      await this.audit(tx, 'billing.pack_ended', p, { size: p.size });
    });
    const { firm } = await this.billing.load();
    const used = await usedBytes(this.prisma.db);
    const packBytes = await packBytesWhere(this.prisma.db, firm.id, countingPacks(now));
    const limit = limitWithPacks(firm.plan, firm.subscriptionStatus, packBytes);
    await this.tellAdmins(
      (a) =>
        storagePackEndedTemplate({
          name: a.name,
          firmName: firm.name,
          pack: STORAGE_PACKS[p.size].label,
          used: formatBytes(used),
          limit: limit === null ? 'unlimited' : formatBytes(limit),
          storageUrl: this.billing.firmUrl(firm.slug, '/settings/storage'),
        }),
      `pack-ended:${p.id}`,
    );
  }

  // ───────────── renewal guard (called by BillingService's guard, inside its lease) ─────────────

  /**
   * The guard's rule for packs (SPEC "Renewal guard, packs"): at most one live Paystack
   * subscription per pack. A live pack-plan subscription that no firm has on record:
   * - linked only to this firm's one PENDING pack (no renewal saved) of the same size and
   *   interval: the purchase created it, then stopped before saving it;
   * - stopped (a double) when the firm has no PENDING pack waiting for a renewal;
   * - otherwise (more than one candidate, or PENDING packs that don't match) returned as unclear:
   *   the console's "Unclear subscription owner" alert, never linked or stopped. Likewise on a
   *   billing email shared by more than one firm. Another firm's recorded pack is never touched.
   */
  async guard(
    firmId: string,
    live: ProviderSubscription[],
    shared: boolean,
  ): Promise<{
    stopped: ProviderSubscription[];
    adopted: number;
    unclear: ProviderSubscription[];
  }> {
    let packCodes = await this.driver.knownPackCodes();
    if (live.some((x) => !packCodes.has(x.planCode)))
      packCodes = await this.driver.knownPackCodes({ fresh: true });
    const onPack = live.filter((x) => isLive(x.status) && packCodes.has(x.planCode));
    if (!onPack.length) return { stopped: [], adopted: 0, unclear: [] };
    const mine = await this.prisma.db.storagePack.findMany({
      where: { status: { in: [...HELD] } },
    });
    const ours = new Set(mine.map((p) => p.paystackSubscriptionCode).filter(Boolean));
    // Unscoped on purpose: codes only, to leave another firm's packs alone.
    const theirs = new Set(
      (
        await this.prisma.unscoped.storagePack.findMany({
          where: {
            firmId: { not: firmId },
            paystackSubscriptionCode: { in: onPack.map((x) => x.code) },
          },
          select: { paystackSubscriptionCode: true },
        })
      ).map((p) => p.paystackSubscriptionCode),
    );
    const unrecorded = onPack.filter((x) => !ours.has(x.code) && !theirs.has(x.code));
    if (!unrecorded.length) return { stopped: [], adopted: 0, unclear: [] };
    if (shared) return { stopped: [], adopted: 0, unclear: unrecorded };

    // Packs waiting for their renewal to be saved, with the plan code each would renew on.
    const waiting = await Promise.all(
      mine
        .filter((p) => p.status === 'PENDING' && !p.paystackSubscriptionCode)
        .map(async (p) => ({
          p,
          planCode: await this.driver.packPlanCode({ size: p.size, interval: p.interval }),
        })),
    );
    // Each subscription counts its candidates among all of them before anything is linked, so
    // two subscriptions can't share out two packs by the order they were looked at.
    const plan = unrecorded.map((x) => ({
      x,
      matches: waiting.filter((w) => w.planCode === x.planCode).map((w) => w.p),
    }));
    const claims = new Map<string, number>();
    for (const { matches } of plan)
      for (const m of matches) claims.set(m.id, (claims.get(m.id) ?? 0) + 1);

    const stopped: ProviderSubscription[] = [];
    const unclear: ProviderSubscription[] = [];
    let adopted = 0;
    for (const { x, matches } of plan) {
      if (!waiting.length) {
        await this.driver.disableSubscription(x);
        stopped.push(x);
        continue;
      }
      const match = matches.length === 1 && claims.get(matches[0]!.id) === 1 ? matches[0]! : null;
      if (!match) {
        unclear.push(x);
        continue;
      }
      await this.prisma.db.$transaction(async (tx) => {
        await tx.storagePack.update({
          where: { id: match.id },
          data: {
            paystackSubscriptionCode: x.code,
            paystackEmailToken: x.emailToken,
            paystackPlanCode: x.planCode,
          },
        });
        await this.audit(tx, 'billing.pack_renewal_adopted', match, {});
      });
      adopted++;
    }
    if (stopped.length)
      await this.prisma.db.$transaction(async (tx) => {
        await this.auditFirm(tx, 'billing.double_pack_renewal_stopped', {
          stopped: stopped.length,
        });
      });
    return { stopped, adopted, unclear };
  }

  // ───────────── helpers ─────────────

  private async audit(
    tx: ScopedTx,
    action: string,
    pack: Pick<PackRow, 'id'>,
    changes: Record<string, unknown>,
  ) {
    const ctx = RequestContextStore.get();
    await tx.auditLog.create({
      data: {
        firmId: ctx!.firm!.id,
        userId: ctx?.user?.id ?? null,
        userName: ctx?.user?.fullName ?? null,
        action,
        entity: 'storage_pack',
        entityId: pack.id,
        changes: changes as object,
        ip: ctx?.ip ?? null,
        userAgent: ctx?.userAgent ?? null,
      },
    });
  }

  private async auditFirm(tx: ScopedTx, action: string, changes: Record<string, unknown>) {
    const ctx = RequestContextStore.get();
    await tx.auditLog.create({
      data: {
        firmId: ctx!.firm!.id,
        userId: null,
        userName: null,
        action,
        entity: 'storage_pack',
        changes: changes as object,
      },
    });
  }

  private async tellAdmins(render: (a: { name: string }) => RenderedEmail, dedupeKey: string) {
    const firmId = RequestContextStore.firmId()!;
    const admins = await this.prisma.db.membership.findMany({
      where: { status: 'ACTIVE', role: 'ADMIN', user: { status: 'ACTIVE' } },
      select: { id: true, user: { select: { email: true, fullName: true } } },
    });
    for (const a of admins) {
      if (!a.user.email) continue;
      this.email.sendInBackground({
        to: a.user.email,
        email: render({ name: a.user.fullName }),
        firmId,
        dedupeKey: `${dedupeKey}:${a.id}`,
      });
    }
  }
}

type FirmRef = {
  id: string;
  slug: string;
  plan: PackFirm['plan'];
  subscriptionStatus: PackFirm['subscriptionStatus'];
};
type PackFirm = Awaited<ReturnType<typeof firmsWithPacks>>[number];

/**
 * Webhook: the firms a pack event belongs to. By subscription code (one firm), or by the plan's
 * customer and a pack plan code (a customer paying for several firms can match more than one: each
 * checks its own packs with Paystack, so only the one actually charged moves). Unscoped on purpose:
 * the webhook arrives without a firm; only ids come back.
 */
export async function firmsOfPack(
  prisma: PrismaService,
  where: { subscriptionCode: string } | { customerCode: string; planCode: string },
): Promise<FirmRef[]> {
  const select = { id: true, slug: true, plan: true, subscriptionStatus: true } as const;
  if ('subscriptionCode' in where)
    return prisma.unscoped.firm.findMany({
      where: { storagePacks: { some: { paystackSubscriptionCode: where.subscriptionCode } } },
      select,
    });
  return prisma.unscoped.firm.findMany({
    where: {
      subscription: { paystackCustomerCode: where.customerCode },
      storagePacks: { some: { paystackPlanCode: where.planCode } },
    },
    select,
  });
}

/** For the daily job: runs the pack check as each firm with packs. Unscoped lookup on purpose. */
export async function firmsWithPacks(prisma: PrismaService) {
  return prisma.unscoped.firm.findMany({
    where: { storagePacks: { some: { status: { in: [...HELD] } } } },
    select: { id: true, slug: true, plan: true, subscriptionStatus: true },
  });
}
