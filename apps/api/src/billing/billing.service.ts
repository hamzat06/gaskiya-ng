import { randomBytes } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { Queue } from 'bullmq';
import {
  type BillingInterval,
  type BillingSummary,
  type ChoosePlanResponse,
  formatDate,
  GRACE_DAYS,
  type BillingPaymentsResponse,
  type PaidPlan,
  PLAN_LABEL,
  PLANS,
  planPriceKobo,
  type PlanQuote,
  type SeatPick,
  type SubscriptionStatus,
  FOUNDING_LAPSE_DAYS,
  daysBetween,
  FOUNDING_NOTICE_DAYS,
  type FoundingDates,
  foundingStepDown,
  foundingTier,
  formatNaira,
  lagosDateKey,
  paidSeats,
  type PriceTier,
  storageToFreeText,
} from '@gaskiya/shared';
import { currentMember } from '../common/context/current-member.js';
import { RequestContextStore, runAsFirm } from '../common/context/request-context.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { env } from '../config/env.js';
import { MembersService } from '../memberships/members.service.js';
import { SeatsService } from '../memberships/seats.service.js';
import { EmailService } from '../notifications/email.service.js';
import {
  paymentFailedTemplate,
  seatsOverTemplate,
  subscriptionEndedTemplate,
  foundingStepDownTemplate,
} from '../notifications/email.templates.js';
import { lockFirm, type ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { addInterval, effectiveStatus, prorate } from './billing-state.js';
import { QUEUES } from '../jobs/queues.js';
import { PaymentsService } from './payments.service.js';
import { isLive, type ProviderSubscription } from './payments.types.js';
import { PRICE_TIERS } from './plan-codes.js';
import {
  countingPacks,
  limitWithPacks,
  packBytesWhere,
  packsStillCounting,
  usedBytes,
} from '../documents/storage-limits.js';

const DAY = 24 * 3600 * 1000;
/** Renewal guard: a double this close to its payment date is stopped at once, not left to retries. */
export const GUARD_WINDOW_MS = 48 * 3600 * 1000;

/** How long one renewal move may hold the firm's lease before another may take over. */
const RENEWAL_LEASE_MS = 2 * 60 * 1000;
const RETRY_DELAY_MS = 60 * 1000;

/** Another renewal move or guard run holds the firm's lease. Retried, never reported. */
export class RenewalBusyError extends Error {
  constructor() {
    super('another renewal move for this firm is running; retrying');
  }
}

export type GuardResult = (
  | { result: 'nothing to check' | 'one renewal' }
  | { result: 'resolved'; stopped: number }
  | { result: 'warned'; live: number; dueAt: Date | null }
) & {
  /** Live plan subscriptions on a shared customer that no firm has on record: alerted, untouched. */
  unclear?: number;
  /** Storage pack subscriptions no pack has on record: stopped, or adopted by a pack missing one. */
  packsStopped?: number;
  packsAdopted?: number;
};

/** The storage packs' share of the renewal guard (StoragePacksService registers it). */
export type PackGuard = (
  firmId: string,
  live: ProviderSubscription[],
  shared: boolean,
) => Promise<{ stopped: ProviderSubscription[]; adopted: number; unclear: ProviderSubscription[] }>;
/** Losing founding status clears its dates: a firm marked again starts a new 12 months. */
export const NO_FOUNDING_DATES = { foundingDiscountStartedAt: null, foundingStepDownAt: null };

const newReference = (kind: 'co' | 'up') => `gsk_${kind}_${randomBytes(10).toString('hex')}`;

type Sub = NonNullable<Awaited<ReturnType<BillingService['load']>>['sub']>;
type LoadedFirm = Awaited<ReturnType<BillingService['load']>>['firm'];

/**
 * Firm subscriptions (SPEC "Plans, trial and subscriptions").
 *
 * Paystack holds a recurring subscription per firm; we keep the firm's status and dates. A plan
 * change never edits a Paystack subscription: we start a new one on the saved card (first charge
 * on the date the change takes effect) and then disable the old one, so there is never a moment
 * with two that would both renew.
 *
 * Every method that isn't the webhook runs in a firm context (request or runAsFirm), so all reads
 * and writes go through the firm-scoped client.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly seats: SeatsService,
    private readonly members: MembersService,
    private readonly email: EmailService,
    @InjectQueue(QUEUES.billing) private readonly queue: Queue,
  ) {}

  private packGuard: PackGuard | null = null;

  /** StoragePacksService hands in its guard, so packs are checked inside the same lease. */
  setPackGuard(guard: PackGuard) {
    this.packGuard = guard;
  }

  private get driver() {
    return this.payments.driver;
  }

  // ───────────── reading ─────────────

  /** Newest first; the last 100 (a firm pays at most monthly). */
  async paymentHistory(): Promise<BillingPaymentsResponse> {
    const rows = await this.prisma.db.subscriptionPayment.findMany({
      orderBy: { paidAt: 'desc' },
      take: 100,
    });
    return {
      payments: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        plan: r.plan as PaidPlan | null,
        packSize: r.packSize,
        interval: r.interval,
        amountKobo: Number(r.amountKobo),
        reference: r.reference,
        card: r.cardLast4
          ? `${r.cardBrand ? r.cardBrand.charAt(0).toUpperCase() + r.cardBrand.slice(1) : 'Card'} ending ${r.cardLast4}`
          : null,
        paidByName: r.paidByName,
        paidAt: r.paidAt.toISOString(),
      })),
    };
  }

  async summary(): Promise<BillingSummary> {
    const { firm, sub } = await this.load();
    const seats = await this.seats.seats();
    let freeing: string[] = [];
    if (
      sub?.pendingPlan &&
      (sub.pendingDeactivateIds.length || sub.pendingCancelInviteIds.length)
    ) {
      const [people, invites] = await Promise.all([
        this.prisma.db.membership.findMany({
          where: { id: { in: sub.pendingDeactivateIds }, status: 'ACTIVE' },
          select: { user: { select: { fullName: true } } },
        }),
        this.prisma.db.invite.findMany({
          where: { id: { in: sub.pendingCancelInviteIds }, acceptedAt: null, cancelledAt: null },
          select: { email: true },
        }),
      ]);
      freeing = [
        ...people.map((p) => p.user.fullName),
        ...invites.map((i) => `${i.email} (invite)`),
      ];
    }
    const now = new Date();
    return {
      status: firm.subscriptionStatus,
      foundingMember: firm.isFoundingMember,
      founding: firm.isFoundingMember
        ? {
            tier: this.currentTier(firm, sub, now) === 'QUARTER' ? 'QUARTER' : 'HALF',
            startedAt: firm.foundingDiscountStartedAt?.toISOString() ?? null,
            stepDownAt: firm.foundingStepDownAt?.toISOString() ?? null,
            stepsDownOn: this.stepsDownOn(firm, sub, now)?.toISOString() ?? null,
          }
        : null,
      plan: firm.plan,
      interval: sub?.interval ?? null,
      trialEndsAt: firm.trialEndsAt.toISOString(),
      currentPeriodEnd: sub?.currentPeriodEnd?.toISOString() ?? null,
      graceUntil: sub?.graceUntil?.toISOString() ?? null,
      pending:
        sub?.pendingPlan && sub.pendingPlan !== 'ENTERPRISE' && sub.currentPeriodEnd
          ? {
              plan: sub.pendingPlan,
              interval: sub.pendingInterval ?? sub.interval,
              startsOn: sub.currentPeriodEnd.toISOString(),
              freeing,
              byName: sub.pendingByName,
            }
          : null,
      card:
        sub?.cardLast4 && sub.authorizationCode
          ? { brand: sub.cardBrand ?? 'Card', last4: sub.cardLast4, expires: sub.cardExpires ?? '' }
          : null,
      billingEmail: sub?.billingEmail ?? null,
      seats,
      testMode: this.driver.testMode,
      paymentsOpen: this.driver.name !== 'off',
    };
  }

  /** What choosing `plan` billed every `interval` would do now. */
  async quote(plan: PaidPlan, interval: BillingInterval, now = new Date()): Promise<PlanQuote> {
    const { firm, sub } = await this.load();
    const { used } = await this.seats.seats();
    const limit = paidSeats(plan);
    const d = this.dates(firm);
    const kind = this.kindOf(firm.subscriptionStatus, firm.plan, sub, plan, interval);
    const stored = await usedBytes(this.prisma.db);
    // Storage packs (SPEC "Storage packs") add to both sides: the limit now, and the limit when
    // the new plan starts with the packs still paid for then.
    const startsAt = kind === 'SCHEDULED' || kind === 'CURRENT' ? sub!.currentPeriodEnd! : now;
    const [packsNow, packsThen] = await Promise.all([
      packBytesWhere(this.prisma.db, firm.id, countingPacks(now)),
      packBytesWhere(this.prisma.db, firm.id, packsStillCounting(startsAt, now)),
    ]);
    const storageNow = limitWithPacks(firm.plan, firm.subscriptionStatus, packsNow);
    const planThen = PLANS[plan].storageBytes;
    const storageThen = planThen === null ? null : planThen + packsThen;
    // Blocked only by a plan smaller than both what is stored and what the firm has now.
    const storageToFree =
      storageThen !== null &&
      stored > storageThen &&
      (storageNow === null || storageThen < storageNow)
        ? stored - storageThen
        : 0;
    // SPEC "Founding firms": the tier of the period this choice pays for or starts.
    const at = (tier: PriceTier, stepsDownOn: Date | null) => ({
      plan,
      interval,
      priceKobo: planPriceKobo(plan, interval, tier),
      fullPriceKobo: planPriceKobo(plan, interval, 'FULL'),
      founding: firm.isFoundingMember,
      tier,
      laterPriceKobo: tier === 'HALF' ? planPriceKobo(plan, interval, 'QUARTER') : null,
      stepsDownOn: tier === 'HALF' ? (stepsDownOn?.toISOString() ?? null) : null,
      seats: { used, limit },
      seatsToFree: Math.max(0, used - limit),
      storage: { usedBytes: stored, limitBytes: storageThen, packBytes: packsThen },
      storageToFreeBytes: storageToFree,
    });
    if (kind === 'CHECKOUT') {
      const start = this.checkoutStart(firm, now);
      const tier = foundingTier(d, start, interval);
      // The first payment at the founding price starts the 12 months.
      const base = at(tier, firm.foundingStepDownAt ?? foundingStepDown(start));
      return {
        ...base,
        kind,
        dueNowKobo: base.priceKobo,
        startsOn: now.toISOString(),
        coversFrom: start.toISOString(),
        renewsOn: addInterval(start, interval).toISOString(),
      };
    }
    const end = sub!.currentPeriodEnd!;
    if (kind === 'UPGRADE') {
      const current = firm.plan as PaidPlan;
      // The difference at the tier of the period being paid for now (50% or 25% for a founding
      // firm); renewals then follow the tier of each period.
      const nowTier = this.currentTier(firm, sub, now);
      const diff =
        planPriceKobo(plan, sub!.interval, nowTier) -
        planPriceKobo(current, sub!.interval, nowTier);
      return {
        ...at(foundingTier(d, end, interval), this.stepsDownOn(firm, sub, now)),
        kind,
        dueNowKobo: prorate(diff, end, sub!.interval, now),
        startsOn: now.toISOString(),
        coversFrom: now.toISOString(),
        renewsOn: end.toISOString(),
      };
    }
    const base =
      kind === 'CURRENT'
        ? at(this.currentTier(firm, sub, now), this.stepsDownOn(firm, sub, now))
        : at(foundingTier(d, end, interval), this.stepsDownOn(firm, sub, now));
    return {
      ...base,
      kind,
      seatsToFree: kind === 'CURRENT' ? 0 : base.seatsToFree,
      storageToFreeBytes: kind === 'CURRENT' ? 0 : base.storageToFreeBytes,
      dueNowKobo: 0,
      startsOn: (kind === 'CURRENT' ? now : end).toISOString(),
      coversFrom: (kind === 'CURRENT' ? now : end).toISOString(),
      renewsOn: end.toISOString(),
    };
  }

  // ───────────── choosing a plan ─────────────

  async choose(
    plan: PaidPlan,
    interval: BillingInterval,
    free: SeatPick,
  ): Promise<ChoosePlanResponse> {
    const me = currentMember();
    const quote = await this.quote(plan, interval);
    if (quote.kind === 'CURRENT') throw Errors.conflict("That's already your plan.");
    // Storage is checked like seats, but there is nothing to pick: space is freed first.
    if (quote.storageToFreeBytes > 0)
      throw new AppError('STORAGE_LIMIT', 409, storageToFreeText(quote));
    await this.checkPicks(me.membershipId, free, quote.seatsToFree, plan);

    if (quote.kind === 'CHECKOUT')
      return this.startCheckout(plan, interval, free, quote.dueNowKobo);
    if (quote.kind === 'UPGRADE') {
      await this.upgrade(plan, interval, quote.dueNowKobo);
      return { kind: 'UPGRADED' };
    }
    await this.schedule(plan, interval, free);
    return { kind: 'SCHEDULED', startsOn: quote.startsOn };
  }

  private kindOf(
    status: SubscriptionStatus,
    currentPlan: string | null,
    sub: Sub | null,
    plan: PaidPlan,
    interval: BillingInterval,
  ): PlanQuote['kind'] {
    const paidUp =
      (status === 'ACTIVE' || status === 'CANCELLED') &&
      !!sub?.authorizationCode &&
      !!sub.currentPeriodEnd &&
      !!currentPlan &&
      currentPlan !== 'ENTERPRISE';
    if (!paidUp) return 'CHECKOUT';
    const pendingNow = sub.pendingPlan ?? currentPlan;
    const pendingInterval = sub.pendingInterval ?? sub.interval;
    if (
      currentPlan === plan &&
      sub.interval === interval &&
      !sub.pendingPlan &&
      !sub.pendingInterval
    )
      return status === 'CANCELLED' ? 'SCHEDULED' : 'CURRENT';
    if (pendingNow === plan && pendingInterval === interval && status !== 'CANCELLED')
      return 'CURRENT';
    if (PLANS[plan].rank > PLANS[currentPlan as PaidPlan].rank) return 'UPGRADE';
    return 'SCHEDULED';
  }

  /** The picks free enough seats, and are this firm's active members (not you) or pending invites. */
  private async checkPicks(meId: string, free: SeatPick, needed: number, plan: PaidPlan) {
    const ids = new Set(free.memberships);
    if (ids.has(meId)) {
      throw Errors.validation({ free: ["You can't deactivate yourself. Pick someone else."] });
    }
    const [members, invites] = await Promise.all([
      this.prisma.db.membership.count({
        where: { id: { in: [...ids] }, status: 'ACTIVE', user: { status: 'ACTIVE' } },
      }),
      this.prisma.db.invite.count({
        where: {
          id: { in: free.invites },
          acceptedAt: null,
          cancelledAt: null,
          expiresAt: { gt: new Date() },
        },
      }),
    ]);
    if (members !== ids.size || invites !== new Set(free.invites).size) {
      throw Errors.validation({ free: ['Pick from the current members and pending invites.'] });
    }
    if (members + invites < needed) {
      const left = needed - members - invites;
      throw new AppError(
        'SEATS_TO_FREE',
        409,
        `The ${PLAN_LABEL[plan]} plan has ${paidSeats(plan)} seat${paidSeats(plan) === 1 ? '' : 's'}. Pick ${left} more ${left === 1 ? 'person or invite' : 'people or invites'} to remove.`,
      );
    }
  }

  /** Trial, expired, grace or no card: pay the first period on Paystack's checkout. */
  private async startCheckout(
    plan: PaidPlan,
    interval: BillingInterval,
    free: SeatPick,
    amountKobo: number,
  ): Promise<ChoosePlanResponse> {
    const me = currentMember();
    const user = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: me.userId },
      select: { email: true },
    });
    if (!user.email) throw Errors.forbidden();
    const reference = newReference('co');
    await this.prisma.db.billingCheckout.create({
      data: {
        firmId: me.firmId,
        reference,
        plan,
        interval,
        amountKobo,
        email: user.email,
        deactivateIds: free.memberships,
        cancelInviteIds: free.invites,
        createdById: me.userId,
        createdByName: me.userName,
      },
    });
    const { url } = await this.driver.initialize({
      email: user.email,
      amountKobo,
      reference,
      callbackUrl: this.firmUrl(me.firm.slug, '/settings/billing', { reference }),
      metadata: { firm_id: me.firmId, reference, plan, interval },
    });
    this.payments.record(`checkout ${PLAN_LABEL[plan]} ${interval}`, 'STARTED', {
      reference,
      plan,
      interval,
      amount: formatNaira(amountKobo),
    });
    return { kind: 'CHECKOUT', url, reference };
  }

  /**
   * Finishes a checkout once Paystack says it's paid: from the browser's return (verify) or the
   * charge.success webhook, whichever is first. Safe to run twice.
   */
  async completeCheckout(reference: string): Promise<'paid' | 'pending' | 'failed'> {
    const checkout = await this.prisma.db.billingCheckout.findFirst({ where: { reference } });
    if (!checkout) throw Errors.notFound();
    if (checkout.status === 'PAID') return 'paid';
    if (checkout.status === 'FAILED') return 'failed';
    const charge = await this.driver.verify(reference);
    if (charge.status === 'pending') return 'pending';
    // A decline isn't final: Paystack's checkout lets them try another card on the same reference.
    if (charge.status === 'failed') return 'failed';
    if (charge.amountKobo < checkout.amountKobo || !charge.customerCode) {
      await this.prisma.db.billingCheckout.updateMany({
        where: { id: checkout.id, status: 'PENDING' },
        data: { status: 'FAILED' },
      });
      this.payments.record(`checkout ${reference}`, 'REFUSED', { reference, reason: 'amount' });
      return 'failed';
    }

    // Claim it: only one caller goes on to set up the subscription.
    const claimed = await this.prisma.db.billingCheckout.updateMany({
      where: { id: checkout.id, status: 'PENDING' },
      data: { status: 'PAID', paidAt: new Date() },
    });
    if (!claimed.count) return 'paid';

    const now = new Date();
    const { firm, sub } = await this.load();
    const periodStart = this.checkoutStart(firm, now);
    const periodEnd = addInterval(periodStart, checkout.interval);
    // SPEC "Founding firms": the first period paid at the founding price starts the 12 months.
    const startsFounding = firm.isFoundingMember && !firm.foundingDiscountStartedAt;
    const founding = startsFounding
      ? { startedAt: periodStart, stepDownAt: foundingStepDown(periodStart) }
      : null;
    let renewal: { code: string; emailToken: string } | null = null;
    // Renewals start at the next period's tier (for an annual founding year: already 25%).
    const renewalPlan = await this.driver.planCode({
      plan: checkout.plan as PaidPlan,
      interval: checkout.interval,
      tier: foundingTier(
        { ...this.dates(firm), ...(founding ?? {}) },
        periodEnd,
        checkout.interval,
      ),
    });
    if (charge.card?.reusable) {
      try {
        renewal = await this.driver.createSubscription({
          customerCode: charge.customerCode,
          planCode: renewalPlan,
          authorizationCode: charge.card.code,
          startDate: periodEnd,
        });
      } catch (e) {
        // Paid but renewals not set up: the plan runs to its end, and Resume sets them up.
        this.logger.error(`renewal setup failed for ${reference}: ${(e as Error).message}`);
      }
    }
    // The new subscription replaces any earlier one, and any switch that was half done.
    for (const [code, emailToken] of [
      [sub?.paystackSubscriptionCode, sub?.paystackEmailToken],
      [sub?.renewalSwitchCode, sub?.renewalSwitchToken],
    ]) {
      if (!code || !emailToken) continue;
      await this.driver
        .disableSubscription({ code, emailToken })
        .catch((e: Error) => this.logger.error(`disable old subscription failed: ${e.message}`));
    }

    const status: SubscriptionStatus = renewal ? 'ACTIVE' : 'CANCELLED';
    const data = {
      plan: checkout.plan,
      interval: checkout.interval,
      status,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      graceUntil: null,
      pendingPlan: null,
      pendingInterval: null,
      pendingDeactivateIds: [],
      pendingCancelInviteIds: [],
      pendingById: null,
      pendingByName: null,
      cancelAtPeriodEnd: !renewal,
      paystackCustomerCode: charge.customerCode,
      paystackCustomerId: charge.customerId != null ? BigInt(charge.customerId) : null,
      paystackSubscriptionCode: renewal?.code ?? null,
      paystackEmailToken: renewal?.emailToken ?? null,
      paystackPlanCode: renewal ? renewalPlan : null,
      renewalSwitchCode: null,
      renewalSwitchToken: null,
      renewalSwitchPlanCode: null,
      billingEmail: checkout.email,
      authorizationCode: charge.card?.reusable ? charge.card.code : null,
      cardBrand: charge.card?.brand ?? null,
      cardLast4: charge.card?.last4 ?? null,
      cardExpires: charge.card?.expires ?? null,
    };
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firm.id);
      if (sub) await tx.subscription.update({ where: { id: sub.id }, data });
      else await tx.subscription.create({ data: { ...data, firmId: firm.id } });
      await tx.firm.update({
        where: { id: firm.id },
        data: {
          plan: checkout.plan,
          subscriptionStatus: status,
          expiredAt: null,
          ...(founding
            ? {
                foundingDiscountStartedAt: founding.startedAt,
                foundingStepDownAt: founding.stepDownAt,
              }
            : {}),
        },
      });
      if (founding) await this.foundingStarted(tx, founding);
      await tx.subscriptionPayment.create({
        data: {
          firmId: firm.id,
          key: reference,
          kind: 'NEW_PLAN',
          plan: checkout.plan,
          interval: checkout.interval,
          amountKobo: BigInt(charge.amountKobo),
          reference,
          cardBrand: charge.card?.brand ?? null,
          cardLast4: charge.card?.last4 ?? null,
          paidById: checkout.createdById,
          paidByName: checkout.createdByName,
          paidAt: now,
        },
      });
      await this.audit(
        tx,
        'billing.plan_paid',
        {
          plan: checkout.plan,
          interval: checkout.interval,
          amount: formatNaira(charge.amountKobo),
          reference,
          until: periodEnd.toISOString(),
        },
        { id: checkout.createdById, name: checkout.createdByName },
      );
    });
    this.syncContext(checkout.plan, status);
    this.payments.record(`checkout ${reference}`, 'PAID', {
      reference,
      plan: checkout.plan,
      interval: checkout.interval,
      renews: !!renewal,
    });
    await this.freeSeats(checkout.deactivateIds, checkout.cancelInviteIds, checkout.createdById);
    await this.fitSeats(reference);
    return 'paid';
  }

  /** A higher plan, now. The saved card pays the difference for the rest of this period. */
  private async upgrade(plan: PaidPlan, interval: BillingInterval, dueKobo: number) {
    const me = currentMember();
    const { sub } = await this.load();
    const s = sub!;
    let upgradeRef: string | null = null;
    if (dueKobo > 0) {
      const reference = newReference('up');
      upgradeRef = reference;
      const result = await this.driver.chargeCard({
        email: s.billingEmail!,
        authorizationCode: s.authorizationCode!,
        amountKobo: dueKobo,
        reference,
        metadata: { firm_id: me.firmId, reference, plan, kind: 'upgrade' },
      });
      this.payments.record(`upgrade charge ${PLAN_LABEL[plan]}`, result.toUpperCase(), {
        reference,
        amount: formatNaira(dueKobo),
      });
      if (result !== 'success') {
        throw new AppError(
          'PAYMENT_FAILED',
          402,
          `Your ${s.cardBrand ?? 'card'} ending ${s.cardLast4 ?? ''} was declined. Nothing changed.`.replace(
            '  ',
            ' ',
          ),
        );
      }
    }
    // Paid: the firm gets the new plan now, whatever happens next with Paystack.
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, me.firmId);
      await tx.subscription.update({
        where: { id: s.id },
        data: {
          plan,
          status: 'ACTIVE',
          cancelAtPeriodEnd: false,
          pendingPlan: interval === s.interval ? null : plan,
          pendingInterval: interval === s.interval ? null : interval,
          pendingDeactivateIds: [],
          pendingCancelInviteIds: [],
          pendingById: null,
          pendingByName: null,
        },
      });
      await tx.firm.update({
        where: { id: me.firmId },
        data: { plan, subscriptionStatus: 'ACTIVE' },
      });
      if (dueKobo > 0)
        await tx.subscriptionPayment.create({
          data: {
            firmId: me.firmId,
            key: upgradeRef!,
            kind: 'UPGRADE',
            plan,
            interval: s.interval,
            amountKobo: BigInt(dueKobo),
            reference: upgradeRef,
            cardBrand: s.cardBrand,
            cardLast4: s.cardLast4,
            paidById: me.userId,
            paidByName: me.userName,
            paidAt: new Date(),
          },
        });
      await this.audit(tx, 'billing.plan_upgraded', {
        from: s.plan,
        to: plan,
        interval,
        charged: formatNaira(dueKobo),
      });
    });
    this.syncContext(plan, 'ACTIVE');
    // Renewals continue on the new plan (and the chosen interval) from the period end.
    await this.syncRenewalOrRetry('upgrade');
  }

  /** A lower plan or another interval, from the next billing date. Nothing to pay now. */
  private async schedule(plan: PaidPlan, interval: BillingInterval, free: SeatPick) {
    const me = currentMember();
    const { firm, sub } = await this.load();
    const s = sub!;
    const back = firm.plan === plan && s.interval === interval;
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, me.firmId);
      await tx.subscription.update({
        where: { id: s.id },
        data: {
          status: 'ACTIVE',
          cancelAtPeriodEnd: false,
          pendingPlan: back ? null : plan,
          pendingInterval: back ? null : interval,
          pendingDeactivateIds: back ? [] : free.memberships,
          pendingCancelInviteIds: back ? [] : free.invites,
          pendingById: back ? null : me.userId,
          pendingByName: back ? null : me.userName,
        },
      });
      await tx.firm.update({ where: { id: me.firmId }, data: { subscriptionStatus: 'ACTIVE' } });
      await this.audit(tx, back ? 'billing.resumed' : 'billing.change_scheduled', {
        to: plan,
        interval,
        from: firm.plan,
        startsOn: s.currentPeriodEnd!.toISOString(),
      });
    });
    this.syncContext(firm.plan, 'ACTIVE');
    // From the next billing date, renewals are on the scheduled plan.
    await this.syncRenewalOrRetry(back ? 'resume' : 'scheduled change');
  }

  /** Undo a scheduled change: keep the current plan and interval. */
  async keepCurrent(): Promise<void> {
    const { firm, sub } = await this.load();
    if (!sub?.pendingPlan && !sub?.pendingInterval) return;
    if (firm.plan === 'ENTERPRISE' || !firm.plan) throw Errors.forbidden();
    await this.schedule(firm.plan, sub.interval, { memberships: [], invites: [] });
  }

  /** Stop renewals. Access lasts to the end of the paid period (SPEC "Cancellation"). */
  async cancel(opts: { firmClosing?: boolean } = {}): Promise<void> {
    const me = currentMember();
    const { sub, firm } = await this.load();
    if (opts.firmClosing) {
      // Closing the firm: stop any renewal (also one still being retried); nothing to do otherwise.
      if (!sub || !['ACTIVE', 'GRACE'].includes(firm.subscriptionStatus)) return;
    } else if (firm.subscriptionStatus !== 'ACTIVE' || !sub) {
      throw Errors.conflict('Only an active plan can be cancelled.');
    }
    if (sub.paystackSubscriptionCode && sub.paystackEmailToken) {
      await this.driver.disableSubscription({
        code: sub.paystackSubscriptionCode,
        emailToken: sub.paystackEmailToken,
      });
    }
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, me.firmId);
      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          status: 'CANCELLED',
          cancelAtPeriodEnd: true,
          paystackSubscriptionCode: null,
          paystackEmailToken: null,
          pendingPlan: null,
          pendingInterval: null,
          pendingDeactivateIds: [],
          pendingCancelInviteIds: [],
          pendingById: null,
          pendingByName: null,
        },
      });
      await tx.firm.update({ where: { id: me.firmId }, data: { subscriptionStatus: 'CANCELLED' } });
      await this.audit(tx, 'billing.cancelled', {
        until: sub.currentPeriodEnd?.toISOString(),
        ...(opts.firmClosing ? { because: 'firm closed' } : {}),
      });
    });
    this.syncContext(firm.plan, 'CANCELLED');
  }

  /** Renew again after cancelling, before the paid period ends. */
  async resume(): Promise<void> {
    const { sub, firm } = await this.load();
    if (firm.subscriptionStatus !== 'CANCELLED' || !sub?.authorizationCode || !firm.plan) {
      throw Errors.conflict('There is no cancelled plan to resume. Choose a plan instead.');
    }
    if (firm.plan === 'ENTERPRISE') throw Errors.forbidden();
    await this.schedule(firm.plan, sub.interval, { memberships: [], invites: [] });
  }

  // ───────────── moving renewals to another Paystack plan ─────────────

  /**
   * Makes Paystack's renewal match what the firm should pay from its next billing date: the
   * scheduled plan (or the current one), at the founding or full price. Used after an upgrade, a
   * scheduled change, a resume, and founding:mark / unmark. A Paystack subscription is never
   * edited; the switch is:
   *
   * 1. create the new subscription on the saved card, starting on the old one's next payment
   *    date (so nothing is charged now), and record it as a switch in progress;
   * 2. disable the old subscription;
   * 3. make the new one the firm's renewal.
   *
   * Until step 2 the old one keeps the firm covered (no gap). Both start on the same date, so the
   * switch must finish before then: a failure at any step leaves the switch recorded, and the
   * retry (billing-reprice job) carries on from where it stopped instead of creating another.
   */
  async syncRenewal(now = new Date()): Promise<'moved' | 'up to date' | 'nothing to move'> {
    return this.withRenewalLock(() => this.syncRenewalLocked(now));
  }

  /**
   * One renewal move or guard run per firm at a time, across API processes and workers: two at
   * once could each create a new Paystack subscription. A lease on the subscription row, so a
   * crashed holder can't block the firm for more than RENEWAL_LEASE_MS.
   */
  /** One renewal move, guard run or storage pack purchase per firm at a time (a lease). */
  async withRenewalLock<T>(fn: () => Promise<T>): Promise<T> {
    const sub = await this.prisma.db.subscription.findFirst({ select: { id: true } });
    if (!sub) return fn();
    const claimed = await this.prisma.db.subscription.updateMany({
      where: {
        id: sub.id,
        OR: [{ renewalLockUntil: null }, { renewalLockUntil: { lt: new Date() } }],
      },
      data: { renewalLockUntil: new Date(Date.now() + RENEWAL_LEASE_MS) },
    });
    if (!claimed.count) throw new RenewalBusyError();
    try {
      return await fn();
    } finally {
      await this.prisma.db.subscription.update({
        where: { id: sub.id },
        data: { renewalLockUntil: null },
      });
    }
  }

  private async syncRenewalLocked(now: Date): Promise<'moved' | 'up to date' | 'nothing to move'> {
    const { firm, sub } = await this.load();
    if (
      firm.subscriptionStatus !== 'ACTIVE' ||
      !sub?.paystackCustomerCode ||
      !sub.authorizationCode ||
      !sub.currentPeriodEnd ||
      !firm.plan ||
      firm.plan === 'ENTERPRISE'
    )
      return 'nothing to move';
    // The plan, interval and price tier of the next period (50% → 25% is a switch like any other).
    const target = await this.driver.planCode({
      plan: (sub.pendingPlan ?? firm.plan) as PaidPlan,
      interval: sub.pendingInterval ?? sub.interval,
      tier: this.nextTier(firm, sub),
    });
    if (!sub.renewalSwitchCode && sub.paystackSubscriptionCode && sub.paystackPlanCode === target)
      return 'up to date';

    let next =
      sub.renewalSwitchCode && sub.renewalSwitchPlanCode === target
        ? { code: sub.renewalSwitchCode, emailToken: sub.renewalSwitchToken! }
        : null;
    if (sub.renewalSwitchCode && !next) {
      // An unfinished switch to a plan that's no longer wanted: stop it before starting another.
      await this.driver.disableSubscription({
        code: sub.renewalSwitchCode,
        emailToken: sub.renewalSwitchToken!,
      });
      await this.setSwitch(sub.id, null);
    }
    if (!next) {
      const old = sub.paystackSubscriptionCode;
      // The old renewal's own next charge date; ours if Paystack has none (e.g. after a cancel).
      const startDate =
        (old ? await this.driver.nextPaymentDate(old) : null) ?? sub.currentPeriodEnd;
      if (startDate <= now) {
        // A renewal is due right now: let it go through first (webhook / daily job), then retry.
        throw new Error('the renewal date has passed; retrying after the renewal is processed');
      }
      next = await this.driver.createSubscription({
        customerCode: sub.paystackCustomerCode,
        planCode: target,
        authorizationCode: sub.authorizationCode,
        startDate,
      });
      await this.setSwitch(sub.id, { ...next, planCode: target });
    }
    if (sub.paystackSubscriptionCode && sub.paystackSubscriptionCode !== next.code) {
      await this.driver.disableSubscription({
        code: sub.paystackSubscriptionCode,
        emailToken: sub.paystackEmailToken!,
      });
    }
    await this.prisma.db.subscription.update({
      where: { id: sub.id },
      data: {
        paystackSubscriptionCode: next.code,
        paystackEmailToken: next.emailToken,
        paystackPlanCode: target,
        renewalSwitchCode: null,
        renewalSwitchToken: null,
        renewalSwitchPlanCode: null,
      },
    });
    return 'moved';
  }

  private setSwitch(id: string, sw: { code: string; emailToken: string; planCode: string } | null) {
    return this.prisma.db.subscription.update({
      where: { id },
      data: {
        renewalSwitchCode: sw?.code ?? null,
        renewalSwitchToken: sw?.emailToken ?? null,
        renewalSwitchPlanCode: sw?.planCode ?? null,
      },
    });
  }

  /** Moves the firm's next renewal to its current price (after a founding change), via the job. */
  async queueReprice(firmId: string) {
    await this.queue.add('billing-reprice', { firmId });
  }

  /**
   * In a request: try the switch now; if Paystack fails, the change the firm paid for or chose
   * still stands (access is never held back), and the billing-reprice job retries with backoff.
   */
  private async syncRenewalOrRetry(why: string) {
    try {
      await this.syncRenewal();
    } catch (e) {
      const firmId = currentMember().firmId;
      // Busy: another move for this firm is running right now; the retry just follows it.
      if (!(e instanceof RenewalBusyError)) this.renewalMoveFailed(firmId, why, e);
      // Paystack just failed: the first retry waits a minute; the job's backoff does the rest.
      await this.queue.add(
        'billing-reprice',
        { firmId },
        { jobId: `reprice-${firmId}-${Date.now()}`, delay: RETRY_DELAY_MS },
      );
    }
  }

  /**
   * Renewal guard (SPEC "Founding firms", renewal moves). Asks Paystack for every subscription of
   * the firm's customer, including ones we never recorded (created, then our write failed). More
   * than one that can still charge is a double:
   * - keep the newest on the plan the firm should renew on (else the newest);
   * - if any of them charges within 48 hours, stop the others now, make the keeper the firm's
   *   renewal, and alert (Sentry + inspector + audit);
   * - otherwise warn and leave it to the normal switch (billing-reprice), which finishes it.
   * Never changes access: that comes from our own paid-until date. Idempotent.
   */
  async guardRenewals(now = new Date(), opts: { retry?: boolean } = {}): Promise<GuardResult> {
    return this.withRenewalLock(() => this.guardRenewalsLocked(now, opts));
  }

  private async guardRenewalsLocked(now: Date, opts: { retry?: boolean }): Promise<GuardResult> {
    const { firm, sub } = await this.load();
    if (!sub?.paystackCustomerCode) return { result: 'nothing to check' };
    let customerId = sub.paystackCustomerId;
    if (customerId == null) {
      customerId = BigInt(await this.driver.customerId(sub.paystackCustomerCode));
      await this.prisma.db.subscription.update({
        where: { id: sub.id },
        data: { paystackCustomerId: customerId },
      });
    }
    const all = (await this.driver.subscriptionsOf(Number(customerId))).filter((x) =>
      isLive(x.status),
    );
    const {
      live,
      unclear: planUnclear,
      shared,
    } = await this.guardable(firm.id, sub, customerId, all);
    // Storage packs: their own rule (one live subscription per pack), same lease, same alert.
    const packs = this.packGuard
      ? await this.packGuard(firm.id, all, shared)
      : { stopped: [], adopted: 0, unclear: [] };
    if (packs.stopped.length) this.doubleStopped(firm.id, packs.stopped, now);
    const unclear = [...planUnclear, ...packs.unclear];
    await this.unclearOwner(firm.id, sub, unclear);
    const flag = {
      ...(unclear.length ? { unclear: unclear.length } : {}),
      ...(packs.stopped.length ? { packsStopped: packs.stopped.length } : {}),
      ...(packs.adopted ? { packsAdopted: packs.adopted } : {}),
    };
    if (live.length < 2) return { result: 'one renewal', ...flag };

    const target =
      firm.plan && firm.plan !== 'ENTERPRISE'
        ? await this.driver.planCode({
            plan: (sub.pendingPlan ?? firm.plan) as PaidPlan,
            interval: sub.pendingInterval ?? sub.interval,
            tier: sub.currentPeriodEnd ? this.nextTier(firm, sub) : 'FULL',
          })
        : null;
    const newestFirst = [...live].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const keeper = newestFirst.find((x) => x.planCode === target) ?? newestFirst[0]!;
    const others = live.filter((x) => x !== keeper);
    // The first charge any of them would make. Unknown date: treat as due.
    const dates = live.map((x) => x.nextPaymentDate?.getTime() ?? now.getTime());
    const dueAt = new Date(Math.min(...dates));

    if (dueAt.getTime() - now.getTime() > GUARD_WINDOW_MS) {
      this.logger.warn(
        `renewal guard: firm ${firm.id} has ${live.length} live Paystack subscriptions; the switch will finish it`,
      );
      this.payments.record(
        'renewal guard: double subscription',
        'WARNING',
        { firmId: firm.id, live: live.length, dueAt: dueAt.toISOString() },
        firm.id,
      );
      if (!opts.retry)
        await this.queue.add(
          'billing-reprice',
          { firmId: firm.id },
          { jobId: `reprice-${firm.id}-${now.getTime()}` },
        );
      return { result: 'warned', live: live.length, dueAt, ...flag };
    }

    for (const o of others) await this.driver.disableSubscription(o);
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firm.id);
      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          paystackSubscriptionCode: keeper.code,
          paystackEmailToken: keeper.emailToken,
          paystackPlanCode: keeper.planCode,
          renewalSwitchCode: null,
          renewalSwitchToken: null,
          renewalSwitchPlanCode: null,
        },
      });
      await this.audit(tx, 'billing.double_renewal_stopped', {
        stopped: others.length,
        due: dueAt.toISOString(),
      });
    });
    this.doubleStopped(firm.id, others, dueAt);
    return { result: 'resolved', stopped: others.length, ...flag };
  }

  /**
   * The live Paystack subscriptions on this customer that the guard may act on. Only Gaskiya plan
   * subscriptions (anything else on the customer, such as a storage pack, is never touched), and
   * of those only the firm's own: on its record, or on nobody's record. Another firm's recorded
   * subscription is left alone. When the customer (one billing email) pays for more than one firm,
   * an unrecorded one has no clear owner: it comes back as `unclear` and is never stopped.
   */
  private async guardable(
    firmId: string,
    sub: {
      paystackCustomerCode: string | null;
      paystackSubscriptionCode: string | null;
      renewalSwitchCode: string | null;
    },
    customerId: bigint,
    all: ProviderSubscription[],
  ): Promise<{ live: ProviderSubscription[]; unclear: ProviderSubscription[]; shared: boolean }> {
    let plans = await this.driver.knownPlanCodes();
    // A plan made since the list was loaded (another instance created it): look again once.
    if (all.some((x) => !plans.has(x.planCode)))
      plans = await this.driver.knownPlanCodes({ fresh: true });
    const onPlan = all.filter((x) => plans.has(x.planCode));
    const ours = new Set(
      [sub.paystackSubscriptionCode, sub.renewalSwitchCode].filter((c): c is string => !!c),
    );
    const codes = onPlan.map((x) => x.code).filter((c) => !ours.has(c));
    // Unscoped on purpose: other firms on the same Paystack customer, or holding one of these
    // codes. Codes only, so their subscriptions are left alone; nothing else is read.
    const others = await this.prisma.unscoped.subscription.findMany({
      where: {
        firmId: { not: firmId },
        OR: [
          ...(sub.paystackCustomerCode ? [{ paystackCustomerCode: sub.paystackCustomerCode }] : []),
          { paystackCustomerId: customerId },
          { paystackSubscriptionCode: { in: codes } },
          { renewalSwitchCode: { in: codes } },
        ],
      },
      select: { paystackSubscriptionCode: true, renewalSwitchCode: true },
    });
    const theirs = new Set(
      others.flatMap((o) => [o.paystackSubscriptionCode, o.renewalSwitchCode]).filter(Boolean),
    );
    const recorded = onPlan.filter((x) => ours.has(x.code));
    const unrecorded = onPlan.filter((x) => !ours.has(x.code) && !theirs.has(x.code));
    // `shared`: the customer pays for another firm too (asked separately: codes alone miss it).
    const shared = others.some(() => true);
    return shared
      ? { live: recorded, unclear: unrecorded, shared }
      : { live: [...recorded, ...unrecorded], unclear: [], shared };
  }

  /**
   * Raises (once) or clears the "Unclear subscription owner" alert: Urgent in the console's Needs
   * attention, Sentry, the inspector and the firm's audit log. Cleared when the guard no longer
   * finds one (an operator stopped it in Paystack, or a firm's record now has it).
   */
  private async unclearOwner(
    firmId: string,
    sub: { id: string; unclearOwnerSince: Date | null },
    unclear: ProviderSubscription[],
  ) {
    if (!unclear.length) {
      if (!sub.unclearOwnerSince) return;
      await this.prisma.db.$transaction(async (tx) => {
        await tx.subscription.update({ where: { id: sub.id }, data: { unclearOwnerSince: null } });
        await this.audit(tx, 'billing.unclear_subscription_owner_cleared', {});
      });
      return;
    }
    if (sub.unclearOwnerSince) return;
    await this.prisma.db.$transaction(async (tx) => {
      await tx.subscription.update({
        where: { id: sub.id },
        data: { unclearOwnerSince: new Date() },
      });
      await this.audit(tx, 'billing.unclear_subscription_owner', { subscriptions: unclear.length });
    });
    this.unclearOwnerFound(firmId, unclear);
  }

  /** Sentry (error), the log and the inspector: once, when the alert is raised. */
  unclearOwnerFound(firmId: string, unclear: ProviderSubscription[]) {
    const message = `renewal guard: ${unclear.length} Paystack subscription(s) with no clear owner for firm ${firmId} (a billing email shared by more than one firm, or a storage pack renewal matching no single pending pack); not stopped, needs an operator`;
    this.logger.error(message);
    this.payments.record(
      'renewal guard: unclear subscription owner',
      'WARNING',
      { firmId, subscriptions: unclear.map((x) => x.code) },
      firmId,
    );
    Sentry.captureMessage(message, {
      level: 'error',
      tags: { area: 'billing', step: 'unclear-subscription-owner' },
      extra: { firmId, subscriptions: unclear.length },
    });
  }

  /** You are told every time the guard had to step in: it means a switch got stuck. */
  doubleStopped(firmId: string, stopped: ProviderSubscription[], dueAt: Date) {
    const message = `renewal guard stopped ${stopped.length} extra Paystack subscription(s) for firm ${firmId} before ${dueAt.toISOString()}`;
    this.logger.error(message);
    this.payments.record(
      'renewal guard: double subscription stopped',
      'RESOLVED',
      { firmId, stopped: stopped.map((x) => x.code), dueAt: dueAt.toISOString() },
      firmId,
    );
    Sentry.captureMessage(message, {
      level: 'warning',
      tags: { area: 'billing', step: 'double-subscription' },
      extra: { firmId, stopped: stopped.length, dueAt: dueAt.toISOString() },
    });
  }

  /** Logged, sent to Sentry, and shown in the inspector's Payments tab. Never card or email data. */
  renewalMoveFailed(firmId: string, why: string, e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    this.logger.error(`renewal move (${why}) failed for firm ${firmId}: ${message}; will retry`);
    this.payments.record(`renewal move (${why})`, 'FAILED', { firmId, error: message }, firmId);
    Sentry.captureException(e, {
      tags: { area: 'billing', step: 'renewal-move' },
      extra: { firmId, why },
    });
  }

  /**
   * SPEC "Founding firms": EXPIRED for FOUNDING_LAPSE_DAYS without paying ends the founding price.
   * Paying within that time keeps it. Daily job; runs as the firm. Idempotent.
   */
  async endLapsedFounding(now = new Date()): Promise<boolean> {
    const cutoff = new Date(now.getTime() - FOUNDING_LAPSE_DAYS * DAY);
    return this.prisma.db.$transaction(async (tx) => {
      const f = await tx.firm.findFirstOrThrow({
        select: { id: true, isFoundingMember: true, subscriptionStatus: true, expiredAt: true },
      });
      await lockFirm(tx, f.id);
      if (
        !f.isFoundingMember ||
        f.subscriptionStatus !== 'EXPIRED' ||
        !f.expiredAt ||
        f.expiredAt > cutoff
      )
        return false;
      await tx.firm.update({
        where: { id: f.id },
        data: { isFoundingMember: false, foundingMarkedAt: null, ...NO_FOUNDING_DATES },
      });
      await this.audit(tx, 'billing.founding_ended', {
        because: `expired ${FOUNDING_LAPSE_DAYS} days without paying`,
      });
      return true;
    });
  }

  /**
   * SPEC "Founding firms", daily for each founding firm that's paying:
   * - catch-all: when the renewal isn't on the plan and tier of the next period (or a switch is
   *   half done), queue billing-reprice;
   * - 30 and 7 days before the price steps down to 25%, email the Admins (once each; a missed day
   *   is caught up inside the window). Counts only in the audit, never addresses.
   */
  async foundingDaily(
    now = new Date(),
  ): Promise<{ notice: number | null; sent: number; reprice: boolean }> {
    const none = { notice: null, sent: 0, reprice: false };
    const { firm, sub } = await this.load();
    if (
      !firm.isFoundingMember ||
      firm.subscriptionStatus !== 'ACTIVE' ||
      !sub?.currentPeriodEnd ||
      !firm.plan ||
      firm.plan === 'ENTERPRISE'
    )
      return none;
    const renewPlan = (sub.pendingPlan ?? firm.plan) as PaidPlan;
    const renewInterval = sub.pendingInterval ?? sub.interval;
    let reprice = false;
    if (sub.paystackSubscriptionCode && sub.authorizationCode) {
      const target = await this.driver.planCode({
        plan: renewPlan,
        interval: renewInterval,
        tier: this.nextTier(firm, sub),
      });
      reprice = sub.paystackPlanCode !== target || !!sub.renewalSwitchCode;
      if (reprice) await this.queueReprice(firm.id);
    }
    const on = sub.cancelAtPeriodEnd ? null : this.stepsDownOn(firm, sub, now);
    if (!on) return { ...none, reprice };
    const left = daysBetween(lagosDateKey(now), lagosDateKey(on));
    const notice = [...FOUNDING_NOTICE_DAYS]
      .sort((a, b) => a - b)
      .find((d) => left > 0 && left <= d);
    if (!notice) return { ...none, reprice };

    const per = (i: BillingInterval) => (i === 'MONTHLY' ? 'a month' : 'a year');
    const from = formatNaira(planPriceKobo(firm.plan as PaidPlan, sub.interval, 'HALF'));
    const to = formatNaira(planPriceKobo(renewPlan, renewInterval, 'QUARTER'));
    const change =
      sub.interval === renewInterval
        ? `${from} to ${to} ${per(renewInterval)}`
        : `${from} ${per(sub.interval)} to ${to} ${per(renewInterval)}`;
    const email = foundingStepDownTemplate({
      firmName: firm.name,
      change,
      on: formatDate(on),
      link: this.firmUrl(firm.slug, '/settings/billing'),
    });
    const admins = await this.prisma.db.membership.findMany({
      where: { role: 'ADMIN', status: 'ACTIVE', user: { status: 'ACTIVE' } },
      select: { id: true, user: { select: { email: true } } },
    });
    let sent = 0;
    for (const a of admins) {
      if (!a.user.email) continue;
      const ok = await this.email.send({
        to: a.user.email,
        email,
        firmId: firm.id,
        dedupeKey: `founding-step-down:${firm.id}:${notice}:${lagosDateKey(on)}:${a.id}`,
      });
      if (ok) sent++;
    }
    if (sent) {
      await this.prisma.db.$transaction((tx) =>
        this.audit(tx, 'billing.founding_step_down_notice', {
          days: notice,
          on: on.toISOString(),
          sent,
        }),
      );
    }
    return { notice, sent, reprice };
  }

  // ───────────── keeping status right ─────────────

  /**
   * Brings the firm's status up to date: applies a scheduled change whose date has come, asks
   * Paystack about a renewal we haven't heard of (`poll`, daily job only), then expires or moves to
   * grace as `effectiveStatus` says. Idempotent. Returns the status now.
   */
  async refresh(opts: { poll?: boolean } = {}, now = new Date()): Promise<SubscriptionStatus> {
    let { firm, sub } = await this.load();
    if (
      opts.poll &&
      sub &&
      (firm.subscriptionStatus === 'ACTIVE' || firm.subscriptionStatus === 'GRACE')
    ) {
      if (sub.currentPeriodEnd && sub.currentPeriodEnd <= now) {
        await this.renewed(now);
        ({ firm, sub } = await this.load());
      }
    }
    if (
      sub?.currentPeriodEnd &&
      sub.currentPeriodEnd <= now &&
      (sub.pendingPlan || sub.pendingInterval)
    ) {
      await this.applyPending(sub);
      ({ firm, sub } = await this.load());
    }
    const next = effectiveStatus(
      {
        subscriptionStatus: firm.subscriptionStatus,
        trialEndsAt: firm.trialEndsAt,
        currentPeriodEnd: sub?.currentPeriodEnd ?? null,
        graceUntil: sub?.graceUntil ?? null,
      },
      now,
    );
    if (next.status === firm.subscriptionStatus) return next.status;
    const moved = await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firm.id);
      const fresh = await tx.firm.findFirstOrThrow({ select: { subscriptionStatus: true } });
      if (fresh.subscriptionStatus !== firm.subscriptionStatus) return false;
      // SPEC "Founding firms": a cancelled subscription's paid period ending ends the founding
      // price. Grace running out or a trial ending doesn't: an expired firm keeps it for 30 days
      // (endLapsedFounding).
      const foundingEnds =
        firm.isFoundingMember &&
        next.status === 'EXPIRED' &&
        firm.subscriptionStatus === 'CANCELLED';
      await tx.firm.update({
        where: { id: firm.id },
        data: {
          subscriptionStatus: next.status,
          ...(next.status === 'EXPIRED' ? { expiredAt: now } : {}),
          ...(foundingEnds
            ? { isFoundingMember: false, foundingMarkedAt: null, ...NO_FOUNDING_DATES }
            : {}),
        },
      });
      if (foundingEnds)
        await this.audit(tx, 'billing.founding_ended', { because: 'cancelled period ended' });
      if (sub) {
        await tx.subscription.update({
          where: { id: sub.id },
          data: { status: next.status, graceUntil: next.graceUntil },
        });
      }
      await this.audit(tx, `billing.${next.status.toLowerCase()}`, {
        from: firm.subscriptionStatus,
      });
      return true;
    });
    if (moved) {
      this.syncContext(firm.plan, next.status);
      if (next.status === 'EXPIRED') {
        await this.tellAdmins(
          subscriptionEndedTemplate({
            firmName: firm.name,
            trial: firm.subscriptionStatus === 'TRIAL',
            link: this.firmUrl(firm.slug, '/settings/billing'),
            paymentsOpen: this.driver.name !== 'off',
          }),
          `billing-ended:${firm.id}:${firm.subscriptionStatus}:${(sub?.currentPeriodEnd ?? firm.trialEndsAt).toISOString()}`,
        );
      }
    }
    return next.status;
  }

  /** Paystack charged a renewal: move the period end to its next charge date. */
  async renewed(
    now = new Date(),
    charge: { reference?: string; amountKobo?: number } = {},
  ): Promise<void> {
    const { firm, sub } = await this.load();
    if (!sub?.paystackSubscriptionCode || !sub.currentPeriodEnd) return;
    const next = await this.driver.nextPaymentDate(sub.paystackSubscriptionCode);
    if (!next || next <= sub.currentPeriodEnd || next <= now) return;
    const due = sub.pendingPlan || sub.pendingInterval;
    // What this renewal paid for: a scheduled change starts with it.
    const plan = (sub.pendingPlan ?? sub.plan) as PaidPlan;
    const interval = sub.pendingInterval ?? sub.interval;
    const periodStart = sub.currentPeriodEnd;
    // A firm marked while paying: this renewal is its first at the founding price.
    const founding =
      firm.isFoundingMember && !firm.foundingDiscountStartedAt
        ? { startedAt: periodStart, stepDownAt: foundingStepDown(periodStart) }
        : null;
    const tier = foundingTier({ ...this.dates(firm), ...(founding ?? {}) }, periodStart, interval);
    if (due) await this.applyPending(sub);
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firm.id);
      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          currentPeriodStart: periodStart,
          currentPeriodEnd: next,
          status: 'ACTIVE',
          graceUntil: null,
        },
      });
      await tx.firm.update({
        where: { id: firm.id },
        data: {
          subscriptionStatus: 'ACTIVE',
          ...(founding
            ? {
                foundingDiscountStartedAt: founding.startedAt,
                foundingStepDownAt: founding.stepDownAt,
              }
            : {}),
        },
      });
      if (founding) await this.foundingStarted(tx, founding);
      // Keyed by the new period end: the webhook and the daily check can't both add it.
      await tx.subscriptionPayment.createMany({
        data: {
          firmId: firm.id,
          key: `renewal:${next.toISOString()}`,
          kind: 'RENEWAL',
          plan,
          interval,
          amountKobo: BigInt(charge.amountKobo ?? planPriceKobo(plan, interval, tier)),
          reference: charge.reference ?? null,
          cardBrand: sub.cardBrand,
          cardLast4: sub.cardLast4,
          paidAt: now,
        },
        skipDuplicates: true,
      });
      await this.audit(tx, 'billing.renewed', { until: next.toISOString() });
    });
    this.syncContext(null, 'ACTIVE');
    // SPEC "Founding firms": the next renewal may be at another tier (50% → 25%). Moving it now
    // leaves a whole period before it's due; the job is a no-op when it's already right.
    if (firm.isFoundingMember) await this.queueReprice(firm.id);
  }

  /** A renewal failed: 7 days' grace with a banner, and the Admins are told. */
  async renewalFailed(now = new Date()): Promise<void> {
    const { firm, sub } = await this.load();
    if (!sub || firm.subscriptionStatus !== 'ACTIVE') return;
    const graceUntil = new Date(now.getTime() + GRACE_DAYS * DAY);
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firm.id);
      await tx.subscription.update({
        where: { id: sub.id },
        data: { status: 'GRACE', graceUntil },
      });
      await tx.firm.update({ where: { id: firm.id }, data: { subscriptionStatus: 'GRACE' } });
      await this.audit(tx, 'billing.payment_failed', { graceUntil: graceUntil.toISOString() });
    });
    await this.tellAdmins(
      paymentFailedTemplate({
        firmName: firm.name,
        graceUntil: formatDate(graceUntil),
        link: this.firmUrl(firm.slug, '/settings/billing'),
      }),
      `billing-failed:${firm.id}:${sub.currentPeriodEnd?.toISOString()}`,
    );
  }

  /** Paystack stopped the subscription (cancelled from their side): no more renewals. */
  async renewalsStopped(code: string): Promise<void> {
    const { firm, sub } = await this.load();
    if (!sub || sub.paystackSubscriptionCode !== code || firm.subscriptionStatus !== 'ACTIVE')
      return;
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firm.id);
      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          status: 'CANCELLED',
          cancelAtPeriodEnd: true,
          paystackSubscriptionCode: null,
          paystackEmailToken: null,
        },
      });
      await tx.firm.update({ where: { id: firm.id }, data: { subscriptionStatus: 'CANCELLED' } });
      await this.audit(tx, 'billing.cancelled', { by: 'paystack' });
    });
  }

  /** The scheduled plan starts: switch plan and interval, then free the picked seats. */
  private async applyPending(sub: Sub) {
    const plan = sub.pendingPlan ?? sub.plan;
    const interval = sub.pendingInterval ?? sub.interval;
    const claimed = await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, sub.firmId);
      const fresh = await tx.subscription.findFirst({ where: { id: sub.id } });
      if (!fresh || (!fresh.pendingPlan && !fresh.pendingInterval)) return false;
      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          plan,
          interval,
          pendingPlan: null,
          pendingInterval: null,
          pendingDeactivateIds: [],
          pendingCancelInviteIds: [],
          pendingById: null,
          pendingByName: null,
        },
      });
      await tx.firm.update({ where: { id: sub.firmId }, data: { plan } });
      await this.audit(tx, 'billing.change_applied', { plan, interval });
      return true;
    });
    if (!claimed) return;
    this.syncContext(plan, null);
    // The Admin who scheduled it is recorded as having deactivated them.
    await this.freeSeats(sub.pendingDeactivateIds, sub.pendingCancelInviteIds, sub.pendingById);
  }

  /**
   * After a payment: someone may have joined between choosing a smaller plan and paying. Newest
   * pending invites are cancelled first (nobody has access through them yet); if the firm is
   * still over, Admins are told how many to remove. Nobody is deactivated automatically.
   */
  private async fitSeats(reference: string) {
    const { used, limit } = await this.seats.seats();
    if (limit === null || used <= limit) return;
    let over = used - limit;
    const invites = await this.prisma.db.invite.findMany({
      where: { acceptedAt: null, cancelledAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      take: over,
      select: { id: true, email: true },
    });
    if (invites.length) {
      await this.prisma.db.$transaction(async (tx) => {
        await tx.invite.updateMany({
          where: { id: { in: invites.map((i) => i.id) } },
          data: { cancelledAt: new Date() },
        });
        await this.audit(tx, 'billing.invites_cancelled_for_seats', {
          count: invites.length,
          limit,
        });
      });
      over -= invites.length;
    }
    const firm = await this.prisma.db.firm.findFirstOrThrow({ select: { name: true, slug: true } });
    if (over > 0 || invites.length) {
      await this.tellAdmins(
        seatsOverTemplate({
          firmName: firm.name,
          limit,
          over: Math.max(over, 0),
          cancelledInvites: invites.map((i) => i.email),
          membersUrl: this.firmUrl(firm.slug, '/settings/members'),
        }),
        `seats-over:${reference}`,
      );
    }
  }

  /** Deactivates the picked members (cases handed over as when removing someone) and cancels invites. */
  private async freeSeats(memberships: string[], invites: string[], byUserId: string | null) {
    if (invites.length) {
      await this.prisma.db.invite.updateMany({
        where: { id: { in: invites }, acceptedAt: null, cancelledAt: null },
        data: { cancelledAt: new Date() },
      });
    }
    for (const id of memberships) {
      const m = await this.prisma.db.membership.findFirst({
        where: { id, status: 'ACTIVE' },
        select: { userId: true },
      });
      if (!m) continue;
      try {
        await this.members.depart(id, byUserId ?? m.userId, { soleMemberMayGo: false });
      } catch (e) {
        // e.g. the last Admin: they stay, and the firm is over its seats until someone is removed.
        this.logger.warn(`seat pick ${id} not deactivated: ${(e as Error).message}`);
      }
    }
  }

  // ───────────── helpers ─────────────

  async load() {
    const firm = await this.prisma.db.firm.findFirstOrThrow({
      select: {
        id: true,
        name: true,
        slug: true,
        plan: true,
        subscriptionStatus: true,
        trialEndsAt: true,
        signupType: true,
        isFoundingMember: true,
        foundingDiscountStartedAt: true,
        foundingStepDownAt: true,
      },
    });
    const sub = await this.prisma.db.subscription.findFirst({});
    return { firm, sub };
  }

  /** Paying during the trial keeps the trial days left: the paid period starts when it ends. */
  private checkoutStart(
    f: { subscriptionStatus: SubscriptionStatus; trialEndsAt: Date },
    now: Date,
  ) {
    return f.subscriptionStatus === 'TRIAL' && f.trialEndsAt > now ? f.trialEndsAt : now;
  }

  private dates(firm: LoadedFirm): FoundingDates {
    return {
      founding: firm.isFoundingMember,
      startedAt: firm.foundingDiscountStartedAt,
      stepDownAt: firm.foundingStepDownAt,
    };
  }

  /** The tier of the period paid for now; of a monthly period starting `now` when none is. */
  currentTier(firm: LoadedFirm, sub: Sub | null, now = new Date()): PriceTier {
    if (sub?.currentPeriodStart && sub.currentPeriodEnd && sub.currentPeriodEnd > now)
      return foundingTier(this.dates(firm), sub.currentPeriodStart, sub.interval);
    return foundingTier(this.dates(firm), now, 'MONTHLY');
  }

  /** The tier of the next period: the renewal on currentPeriodEnd, at the interval it renews on. */
  private nextTier(firm: LoadedFirm, sub: Sub): PriceTier {
    return foundingTier(
      this.dates(firm),
      sub.currentPeriodEnd!,
      sub.pendingInterval ?? sub.interval,
    );
  }

  /**
   * A founding firm at 50%: the date its price changes to 25% off, the first renewal at it (the
   * step-down date, or this period's end when the next period is already at 25%). Null at 25%,
   * and before the first payment (the 12 months haven't started).
   */
  stepsDownOn(firm: LoadedFirm, sub: Sub | null, now = new Date()): Date | null {
    if (!firm.isFoundingMember || !firm.foundingStepDownAt) return null;
    if (this.currentTier(firm, sub, now) !== 'HALF') return null;
    if (
      sub?.currentPeriodEnd &&
      sub.currentPeriodEnd > now &&
      this.nextTier(firm, sub) === 'QUARTER'
    )
      return sub.currentPeriodEnd;
    return firm.foundingStepDownAt;
  }

  /** Audited once, when the 12 months at 50% start. */
  private foundingStarted(tx: ScopedTx, f: { startedAt: Date; stepDownAt: Date }) {
    return this.audit(tx, 'billing.founding_discount_started', {
      from: f.startedAt.toISOString(),
      stepDownOn: f.stepDownAt.toISOString(),
    });
  }

  /** Later guards and services in this request see the new plan and status. */
  private syncContext(plan: string | null, status: SubscriptionStatus | null) {
    const firm = RequestContextStore.get()?.firm;
    if (!firm) return;
    if (plan) firm.plan = plan as typeof firm.plan;
    if (status) firm.subscriptionStatus = status;
  }

  private async audit(
    tx: ScopedTx,
    action: string,
    changes: Record<string, unknown>,
    by?: { id: string; name: string },
  ) {
    const ctx = RequestContextStore.get();
    await tx.auditLog.create({
      data: {
        firmId: ctx!.firm!.id,
        userId: by?.id ?? ctx?.user?.id ?? null,
        userName: by?.name ?? ctx?.user?.fullName ?? null,
        action,
        entity: 'subscription',
        changes: changes as object,
        ip: ctx?.ip ?? null,
        userAgent: ctx?.userAgent ?? null,
      },
    });
  }

  private async tellAdmins(email: ReturnType<typeof paymentFailedTemplate>, dedupeKey: string) {
    const firmId = RequestContextStore.firmId()!;
    const admins = await this.prisma.db.membership.findMany({
      where: { status: 'ACTIVE', role: 'ADMIN', user: { status: 'ACTIVE' } },
      select: { id: true, user: { select: { email: true } } },
    });
    for (const a of admins) {
      if (!a.user.email) continue;
      this.email.sendInBackground({
        to: a.user.email,
        email,
        firmId,
        dedupeKey: `${dedupeKey}:${a.id}`,
      });
    }
  }

  firmUrl(slug: string, path: string, query?: Record<string, string>): string {
    const url = new URL(env().WEB_BASE_URL);
    url.hostname = `${slug}.${url.hostname}`;
    url.pathname = path;
    if (query) url.search = new URLSearchParams(query).toString();
    return url.toString();
  }

  /** Webhook: run `fn` as the firm that owns a checkout reference or Paystack subscription. */
  async asFirmOf(
    where:
      | { reference: string }
      | { subscriptionCode: string }
      | { customerCode: string; planCode: string },
    fn: () => Promise<void>,
  ): Promise<string | null> {
    let firmId: string | null = null;
    if ('reference' in where) {
      // Unscoped on purpose: the webhook arrives without a firm; we find it from the reference.
      const c = await this.prisma.unscoped.billingCheckout.findUnique({
        where: { reference: where.reference },
        select: { firmId: true },
      });
      firmId = c?.firmId ?? null;
    } else if ('subscriptionCode' in where) {
      const s = await this.prisma.unscoped.subscription.findFirst({
        where: {
          OR: [
            { paystackSubscriptionCode: where.subscriptionCode },
            { renewalSwitchCode: where.subscriptionCode },
          ],
        },
        select: { firmId: true },
      });
      firmId = s?.firmId ?? null;
    } else {
      // One Paystack customer (an email) can pay for several firms: match on the plan too.
      const subs = await this.prisma.unscoped.subscription.findMany({
        where: {
          paystackCustomerCode: where.customerCode,
          paystackSubscriptionCode: { not: null },
        },
        select: {
          firmId: true,
          plan: true,
          interval: true,
          pendingPlan: true,
          pendingInterval: true,
        },
      });
      for (const s of subs) {
        const plans = [
          [s.plan, s.interval],
          [s.pendingPlan ?? s.plan, s.pendingInterval ?? s.interval],
        ] as const;
        for (const [p, i] of plans) {
          if (p === 'ENTERPRISE') continue;
          for (const tier of PRICE_TIERS) {
            const code = await this.driver.planCode({ plan: p, interval: i, tier });
            if (code === where.planCode) firmId = s.firmId;
          }
        }
      }
    }
    if (!firmId) return null;
    const firm = await this.prisma.unscoped.firm.findUniqueOrThrow({
      where: { id: firmId },
      select: { id: true, slug: true, plan: true, subscriptionStatus: true },
    });
    await runAsFirm(firm, fn);
    return firmId;
  }
}
