import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PaymentsDriver, ProviderSubscription, VerifiedCharge } from './payments.types.js';
import { packCodeOverride, planCodeOverride } from './plan-code-source.js';
import { ALL_PACK_KEYS, ALL_PLAN_KEYS, type PackKey, type PlanKey } from './plan-codes.js';

/** Customer codes this driver makes. Paystack never issues one like it. */
export const FAKE_CUSTOMER_PREFIX = 'CUS_fake_';

/** Signs the fake driver's webhooks. Tests sign events with it; it never protects real money. */
export const FAKE_WEBHOOK_KEY = 'fake-paystack-webhook-key';

interface FakeCheckout {
  email: string;
  amountKobo: number;
  outcome: 'success' | 'failed' | null;
}

/**
 * PAYMENTS_DRIVER=fake: no network. Checkout goes to the web app's test-checkout page, where the
 * person picks "Pay" or "Decline". State lives in memory (tests, local runs without a key).
 */
export class FakePaymentsDriver implements PaymentsDriver {
  readonly name = 'fake' as const;
  readonly testMode = true;
  readonly checkouts = new Map<string, FakeCheckout>();
  readonly subscriptions = new Map<
    string,
    {
      planCode: string;
      customerCode: string;
      nextPaymentDate: Date;
      disabled: boolean;
      /** Tests: Paystack's status, e.g. "attention" after a failed charge. Disabled = cancelled. */
      status?: string;
      createdAt: Date;
    }
  >();
  /** Tests: Paystack-side subscription listing fails (outage). */
  failListing = false;
  /** Tests: the next createSubscription / disableSubscription call fails, as a Paystack outage. */
  failNext: { create?: boolean; disable?: boolean } = {};
  /** Tests: the next saved-card charge is declined. */
  declineNextCharge = false;
  readonly charges: { reference: string; amountKobo: number }[] = [];

  planCode(k: PlanKey): Promise<string> {
    return Promise.resolve(
      planCodeOverride(k) ??
        `PLN_fake_${k.plan}_${k.interval}${{ FULL: '', HALF: '_FOUNDING', QUARTER: '_FOUNDING_25' }[k.tier]}`,
    );
  }

  async knownPlanCodes(): Promise<Set<string>> {
    return new Set(await Promise.all(ALL_PLAN_KEYS.map((k) => this.planCode(k))));
  }

  /** e.g. PLN_fake_PACK_25GB_MONTHLY. */
  packPlanCode(k: PackKey): Promise<string> {
    return Promise.resolve(packCodeOverride(k) ?? `PLN_fake_${k.size}_${k.interval}`);
  }

  async knownPackCodes(): Promise<Set<string>> {
    return new Set(await Promise.all(ALL_PACK_KEYS.map((k) => this.packPlanCode(k))));
  }

  initialize(p: Parameters<PaymentsDriver['initialize']>[0]) {
    this.checkouts.set(p.reference, { email: p.email, amountKobo: p.amountKobo, outcome: null });
    const url = new URL(p.callbackUrl);
    url.pathname = '/settings/billing/test-checkout';
    url.search = new URLSearchParams({ reference: p.reference }).toString();
    return Promise.resolve({ url: url.toString() });
  }

  /** The test checkout page's "Pay" or "Decline". */
  complete(reference: string, outcome: 'success' | 'failed'): boolean {
    const c = this.checkouts.get(reference);
    if (!c) return false;
    c.outcome = outcome;
    return true;
  }

  verify(reference: string): Promise<VerifiedCharge> {
    const c = this.checkouts.get(reference);
    const status = !c || c.outcome === 'failed' ? 'failed' : c.outcome ? 'success' : 'pending';
    return Promise.resolve({
      status,
      amountKobo: c?.amountKobo ?? 0,
      customerCode: c ? `${FAKE_CUSTOMER_PREFIX}${c.email}` : null,
      customerId: c ? fakeCustomerId(`${FAKE_CUSTOMER_PREFIX}${c.email}`) : null,
      email: c?.email ?? null,
      card:
        status === 'success'
          ? {
              code: `AUTH_fake_${reference}`,
              reusable: true,
              brand: 'Visa',
              last4: '4081',
              expires: '12/30',
            }
          : null,
    });
  }

  chargeCard(p: Parameters<PaymentsDriver['chargeCard']>[0]) {
    if (this.declineNextCharge) {
      this.declineNextCharge = false;
      return Promise.resolve('failed' as const);
    }
    this.charges.push({ reference: p.reference, amountKobo: p.amountKobo });
    // Paystack can verify a saved-card charge by its reference too.
    this.checkouts.set(p.reference, {
      email: p.email,
      amountKobo: p.amountKobo,
      outcome: 'success',
    });
    return Promise.resolve('success' as const);
  }

  createSubscription(p: Parameters<PaymentsDriver['createSubscription']>[0]) {
    if (this.failNext.create) {
      this.failNext.create = false;
      return Promise.reject(new Error('Paystack is unavailable (test)'));
    }
    const code = `SUB_fake_${randomBytes(6).toString('hex')}`;
    this.subscriptions.set(code, {
      planCode: p.planCode,
      customerCode: p.customerCode,
      nextPaymentDate: p.startDate,
      disabled: false,
      createdAt: new Date(Date.now() + this.subscriptions.size), // strictly increasing
    });
    return Promise.resolve({ code, emailToken: `tok_${code}` });
  }

  disableSubscription(p: { code: string }) {
    if (this.failNext.disable) {
      this.failNext.disable = false;
      return Promise.reject(new Error('Paystack is unavailable (test)'));
    }
    const s = this.subscriptions.get(p.code);
    if (s) s.disabled = true;
    return Promise.resolve();
  }

  /** Tests: subscriptions that would charge this customer, with their dates. */
  liveFor(customerCode: string) {
    return [...this.subscriptions.entries()]
      .filter(([, x]) => x.customerCode === customerCode && !x.disabled)
      .map(([code, x]) => ({ code, ...x }));
  }

  customerId(customerCode: string) {
    return Promise.resolve(fakeCustomerId(customerCode));
  }

  subscriptionsOf(customerId: number): Promise<ProviderSubscription[]> {
    if (this.failListing) return Promise.reject(new Error('Paystack is unavailable (test)'));
    return Promise.resolve(
      [...this.subscriptions.entries()]
        .filter(([, x]) => fakeCustomerId(x.customerCode) === customerId)
        .map(([code, x]) => ({
          code,
          emailToken: `tok_${code}`,
          planCode: x.planCode,
          status: x.disabled ? 'cancelled' : (x.status ?? 'active'),
          nextPaymentDate: x.nextPaymentDate,
          createdAt: x.createdAt,
        })),
    );
  }

  nextPaymentDate(code: string) {
    return Promise.resolve(this.subscriptions.get(code)?.nextPaymentDate ?? null);
  }

  verifySignature(rawBody: Buffer, signature: string | undefined): boolean {
    if (!signature || !/^[0-9a-f]{128}$/i.test(signature)) return false;
    const expected = createHmac('sha512', FAKE_WEBHOOK_KEY).update(rawBody).digest();
    return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
  }
}

/** A stable numeric id per fake customer code, as Paystack gives each customer. */
export function fakeCustomerId(customerCode: string): number {
  let h = 0;
  for (const ch of customerCode) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (h % 2_000_000_000) + 1;
}
