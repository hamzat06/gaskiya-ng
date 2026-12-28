import { randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  type BillingInterval,
  type BillingSummary,
  type ChoosePlanResponse,
  formatDate,
  GRACE_DAYS,
  type BillingPaymentsResponse,
  type PaidPlan,
  PLAN_LABEL,
  PLAN_PRICE_KOBO,
  PLAN_RANK,
  type PlanQuote,
  type SeatPick,
  type SubscriptionStatus,
  formatNaira,
  paidSeats,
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
} from '../notifications/email.templates.js';
import { lockFirm, type ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { addInterval, effectiveStatus, prorate } from './billing-state.js';
import { PaymentsService } from './payments.service.js';

const DAY = 24 * 3600 * 1000;
const newReference = (kind: 'co' | 'up') => `gsk_${kind}_${randomBytes(10).toString('hex')}`;

type Sub = NonNullable<Awaited<ReturnType<BillingService['load']>>['sub']>;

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
  ) {}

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
        plan: r.plan as PaidPlan,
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
    return {
      status: firm.subscriptionStatus,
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
    };
  }

  /** What choosing `plan` billed every `interval` would do now. */
  async quote(plan: PaidPlan, interval: BillingInterval, now = new Date()): Promise<PlanQuote> {
    const { firm, sub } = await this.load();
    const { used } = await this.seats.seats();
    const limit = paidSeats(plan);
    const price = PLAN_PRICE_KOBO[plan][interval];
    const base = {
      plan,
      interval,
      priceKobo: price,
      seats: { used, limit },
      seatsToFree: Math.max(0, used - limit),
    };
    const kind = this.kindOf(firm.subscriptionStatus, firm.plan, sub, plan, interval);
    if (kind === 'CHECKOUT') {
      const start = this.checkoutStart(firm, now);
      return {
        ...base,
        kind,
        dueNowKobo: price,
        startsOn: now.toISOString(),
        coversFrom: start.toISOString(),
        renewsOn: addInterval(start, interval).toISOString(),
      };
    }
    const end = sub!.currentPeriodEnd!;
    if (kind === 'UPGRADE') {
      const current = firm.plan as PaidPlan;
      const diff = PLAN_PRICE_KOBO[plan][sub!.interval] - PLAN_PRICE_KOBO[current][sub!.interval];
      return {
        ...base,
        kind,
        dueNowKobo: prorate(diff, end, sub!.interval, now),
        startsOn: now.toISOString(),
        coversFrom: now.toISOString(),
        renewsOn: end.toISOString(),
      };
    }
    return {
      ...base,
      kind,
      seatsToFree: kind === 'CURRENT' ? 0 : base.seatsToFree,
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
    if (PLAN_RANK[plan] > PLAN_RANK[currentPlan as PaidPlan]) return 'UPGRADE';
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
    const periodEnd = addInterval(this.checkoutStart(firm, now), checkout.interval);
    let renewal: { code: string; emailToken: string } | null = null;
    if (charge.card?.reusable) {
      try {
        renewal = await this.driver.createSubscription({
          customerCode: charge.customerCode,
          planCode: await this.driver.planCode(checkout.plan as PaidPlan, checkout.interval),
          authorizationCode: charge.card.code,
          startDate: periodEnd,
        });
      } catch (e) {
        // Paid but renewals not set up: the plan runs to its end, and Resume sets them up.
        this.logger.error(`renewal setup failed for ${reference}: ${(e as Error).message}`);
      }
    }
    if (sub?.paystackSubscriptionCode && sub.paystackEmailToken) {
      await this.driver
        .disableSubscription({
          code: sub.paystackSubscriptionCode,
          emailToken: sub.paystackEmailToken,
        })
        .catch((e: Error) => this.logger.error(`disable old subscription failed: ${e.message}`));
    }

    const status: SubscriptionStatus = renewal ? 'ACTIVE' : 'CANCELLED';
    const data = {
      plan: checkout.plan,
      interval: checkout.interval,
      status,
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
      paystackSubscriptionCode: renewal?.code ?? null,
      paystackEmailToken: renewal?.emailToken ?? null,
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
        data: { plan: checkout.plan, subscriptionStatus: status },
      });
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
    // Renewals continue on the new plan (and the chosen interval) from the period end.
    await this.replaceRenewal(s, plan, interval);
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
  }

  /** A lower plan or another interval, from the next billing date. Nothing to pay now. */
  private async schedule(plan: PaidPlan, interval: BillingInterval, free: SeatPick) {
    const me = currentMember();
    const { firm, sub } = await this.load();
    const s = sub!;
    await this.replaceRenewal(s, plan, interval);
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

  /**
   * Starts renewals on `plan`/`interval` from the period end on the saved card, then stops the
   * old ones. If stopping the old fails, the new one is stopped too and nothing changes.
   */
  private async replaceRenewal(s: Sub, plan: PaidPlan, interval: BillingInterval) {
    const next = await this.driver.createSubscription({
      customerCode: s.paystackCustomerCode!,
      planCode: await this.driver.planCode(plan, interval),
      authorizationCode: s.authorizationCode!,
      startDate: s.currentPeriodEnd!,
    });
    if (s.paystackSubscriptionCode && s.paystackEmailToken) {
      try {
        await this.driver.disableSubscription({
          code: s.paystackSubscriptionCode,
          emailToken: s.paystackEmailToken,
        });
      } catch (e) {
        await this.driver
          .disableSubscription({ code: next.code, emailToken: next.emailToken })
          .catch(() => undefined);
        throw e;
      }
    }
    await this.prisma.db.subscription.update({
      where: { id: s.id },
      data: { paystackSubscriptionCode: next.code, paystackEmailToken: next.emailToken },
    });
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
      await tx.firm.update({ where: { id: firm.id }, data: { subscriptionStatus: next.status } });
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
    if (due) await this.applyPending(sub);
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firm.id);
      await tx.subscription.update({
        where: { id: sub.id },
        data: { currentPeriodEnd: next, status: 'ACTIVE', graceUntil: null },
      });
      await tx.firm.update({ where: { id: firm.id }, data: { subscriptionStatus: 'ACTIVE' } });
      // Keyed by the new period end: the webhook and the daily check can't both add it.
      await tx.subscriptionPayment.createMany({
        data: {
          firmId: firm.id,
          key: `renewal:${next.toISOString()}`,
          kind: 'RENEWAL',
          plan,
          interval,
          amountKobo: BigInt(charge.amountKobo ?? PLAN_PRICE_KOBO[plan][interval]),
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
      const s = await this.prisma.unscoped.subscription.findUnique({
        where: { paystackSubscriptionCode: where.subscriptionCode },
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
          if ((await this.driver.planCode(p, i)) === where.planCode) firmId = s.firmId;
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
