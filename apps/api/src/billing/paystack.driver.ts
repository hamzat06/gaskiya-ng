import { createHmac, timingSafeEqual } from 'node:crypto';
import { type BillingInterval, packPriceKobo, planPriceKobo } from '@gaskiya/shared';
import { AppError } from '../common/http/app-error.js';
import type {
  PaymentsDriver,
  ProviderSubscription,
  SavedCard,
  VerifiedCharge,
} from './payments.types.js';
import { packCodeOverride, planCodeOverride } from './plan-code-source.js';
import {
  ALL_PACK_KEYS,
  ALL_PLAN_KEYS,
  type PackKey,
  packName,
  type PlanKey,
  planName,
} from './plan-codes.js';

type Call = (method: 'GET' | 'POST', path: string, status: number | 'error', ms: number) => void;

interface Envelope<T> {
  status: boolean;
  message?: string;
  data: T;
}

interface PaystackAuthorization {
  authorization_code: string;
  reusable: boolean;
  brand: string;
  last4: string;
  exp_month: string;
  exp_year: string;
}

const INTERVAL: Record<BillingInterval, 'monthly' | 'annually'> = {
  MONTHLY: 'monthly',
  ANNUAL: 'annually',
};

/** Paystack's API. Request and response bodies are never logged: they carry emails and cards. */
export class PaystackDriver implements PaymentsDriver {
  readonly name = 'paystack' as const;
  readonly testMode: boolean;
  private plans?: Promise<Map<string, string>>;

  constructor(
    private readonly secretKey: string,
    private readonly baseUrl: string,
    private readonly onCall: Call,
  ) {
    this.testMode = secretKey.startsWith('sk_test_');
  }

  async planCode(k: PlanKey): Promise<string> {
    return (
      planCodeOverride(k) ??
      this.findOrCreate(planName(k), k.interval, planPriceKobo(k.plan, k.interval, k.tier))
    );
  }

  async packPlanCode(k: PackKey): Promise<string> {
    return (
      packCodeOverride(k) ??
      this.findOrCreate(packName(k), k.interval, packPriceKobo(k.size, k.interval))
    );
  }

  /** The Paystack plan with this name, made (at this price) when there is none. */
  private async findOrCreate(
    name: string,
    interval: BillingInterval,
    amountKobo: number,
  ): Promise<string> {
    const known = await (this.plans ??= this.loadPlans().catch((e: unknown) => {
      this.plans = undefined;
      throw e;
    }));
    const found = known.get(name);
    if (found) return found;
    const created = await this.call<{ plan_code: string }>('POST', '/plan', {
      name,
      interval: INTERVAL[interval],
      amount: amountKobo,
      currency: 'NGN',
    });
    known.set(name, created.plan_code);
    return created.plan_code;
  }

  async knownPlanCodes(opts: { fresh?: boolean } = {}): Promise<Set<string>> {
    if (opts.fresh) this.plans = undefined;
    const known = await (this.plans ??= this.loadPlans().catch((e: unknown) => {
      this.plans = undefined;
      throw e;
    }));
    const codes = new Set<string>();
    for (const k of ALL_PLAN_KEYS) {
      const code = planCodeOverride(k) ?? known.get(planName(k));
      if (code) codes.add(code);
    }
    return codes;
  }

  async knownPackCodes(opts: { fresh?: boolean } = {}): Promise<Set<string>> {
    if (opts.fresh) this.plans = undefined;
    const known = await (this.plans ??= this.loadPlans().catch((e: unknown) => {
      this.plans = undefined;
      throw e;
    }));
    const codes = new Set<string>();
    for (const k of ALL_PACK_KEYS) {
      const code = packCodeOverride(k) ?? known.get(packName(k));
      if (code) codes.add(code);
    }
    return codes;
  }

  async initialize(p: Parameters<PaymentsDriver['initialize']>[0]) {
    const data = await this.call<{ authorization_url: string }>('POST', '/transaction/initialize', {
      email: p.email,
      amount: p.amountKobo,
      currency: 'NGN',
      reference: p.reference,
      callback_url: p.callbackUrl,
      // A card is the only channel that leaves a reusable authorization for renewals.
      channels: ['card'],
      metadata: p.metadata,
    });
    return { url: data.authorization_url };
  }

  async verify(reference: string): Promise<VerifiedCharge> {
    const d = await this.call<{
      status: string;
      amount: number;
      customer?: { id?: number; customer_code?: string; email?: string };
      authorization?: PaystackAuthorization;
    }>('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
    return {
      // "abandoned" means started but not paid yet; the person can still pay, or retry another
      // card after a decline, on the same checkout. Only "success" is final.
      status: d.status === 'success' ? 'success' : d.status === 'failed' ? 'failed' : 'pending',
      amountKobo: d.amount,
      customerCode: d.customer?.customer_code ?? null,
      customerId: d.customer?.id ?? null,
      email: d.customer?.email ?? null,
      card: d.authorization?.authorization_code ? card(d.authorization) : null,
    };
  }

  async chargeCard(p: Parameters<PaymentsDriver['chargeCard']>[0]) {
    try {
      const d = await this.call<{ status: string }>('POST', '/transaction/charge_authorization', {
        email: p.email,
        amount: p.amountKobo,
        currency: 'NGN',
        authorization_code: p.authorizationCode,
        reference: p.reference,
        metadata: p.metadata,
      });
      return d.status === 'success' ? 'success' : 'failed';
    } catch (e) {
      // A declined card comes back as a 4xx; anything else (Paystack down) is not a decline.
      if (e instanceof AppError && e.code === 'PAYMENT_FAILED' && e.getStatus() === 402)
        return 'failed';
      throw e;
    }
  }

  async createSubscription(p: Parameters<PaymentsDriver['createSubscription']>[0]) {
    const d = await this.call<{ subscription_code: string; email_token: string }>(
      'POST',
      '/subscription',
      {
        customer: p.customerCode,
        plan: p.planCode,
        authorization: p.authorizationCode,
        start_date: p.startDate.toISOString(),
      },
    );
    return { code: d.subscription_code, emailToken: d.email_token };
  }

  async disableSubscription(p: { code: string; emailToken: string }) {
    try {
      await this.call('POST', '/subscription/disable', { code: p.code, token: p.emailToken });
    } catch (e) {
      // Already disabled or completed: Paystack answers 400. Nothing left to stop.
      if (e instanceof AppError && e.getStatus() === 402) return;
      throw e;
    }
  }

  async customerId(customerCode: string): Promise<number> {
    const d = await this.call<{ id: number }>(
      'GET',
      `/customer/${encodeURIComponent(customerCode)}`,
    );
    return d.id;
  }

  /** GET /subscription filters by the numeric customer id (a customer code matches nothing). */
  async subscriptionsOf(customerId: number): Promise<ProviderSubscription[]> {
    const out: ProviderSubscription[] = [];
    for (let page = 1; ; page++) {
      const { data, meta } = await this.request<
        {
          subscription_code: string;
          email_token: string;
          status: string;
          next_payment_date: string | null;
          createdAt: string;
          plan?: { plan_code?: string };
        }[]
      >('GET', `/subscription?customer=${customerId}&perPage=100&page=${page}`);
      for (const x of data)
        out.push({
          code: x.subscription_code,
          emailToken: x.email_token,
          planCode: x.plan?.plan_code ?? '',
          status: x.status,
          nextPaymentDate: x.next_payment_date ? new Date(x.next_payment_date) : null,
          createdAt: new Date(x.createdAt),
        });
      if (!data.length || page >= (meta?.pageCount ?? 1)) return out;
    }
  }

  async nextPaymentDate(code: string): Promise<Date | null> {
    const d = await this.call<{ next_payment_date: string | null }>(
      'GET',
      `/subscription/${encodeURIComponent(code)}`,
    );
    return d.next_payment_date ? new Date(d.next_payment_date) : null;
  }

  verifySignature(rawBody: Buffer, signature: string | undefined): boolean {
    if (!signature || !/^[0-9a-f]{128}$/i.test(signature)) return false;
    const expected = createHmac('sha512', this.secretKey).update(rawBody).digest();
    return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
  }

  private async loadPlans(): Promise<Map<string, string>> {
    const list = await this.call<{ name: string; plan_code: string; amount: number }[]>(
      'GET',
      '/plan?perPage=100',
    );
    const map = new Map<string, string>();
    for (const p of list) map.set(p.name, p.plan_code);
    return map;
  }

  /**
   * One Paystack request. Errors: 4xx → 402 PAYMENT_FAILED with a generic message (Paystack's own
   * wording can include card details); network or 5xx → 502.
   */
  private async call<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
    return (await this.request<T>(method, path, body)).data;
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: object) {
    let res!: Response;
    for (let attempt = 0; ; attempt++) {
      const started = Date.now();
      try {
        res = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${this.secretKey}`,
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        this.onCall(method, path, 'error', Date.now() - started);
        throw unavailable();
      }
      this.onCall(method, path, res.status, Date.now() - started);
      // Rate limited: nothing was done, so waiting and asking again is safe (Retry-After if given).
      if (res.status !== 429 || attempt >= MAX_429_RETRIES) break;
      const after = Number(res.headers.get('retry-after'));
      await pause(after > 0 ? Math.min(after, 30) * 1000 : 1000 * 2 ** attempt);
    }
    const json = (await res.json().catch(() => null)) as
      (Envelope<T> & { meta?: { pageCount?: number } }) | null;
    if (res.status >= 500 || res.status === 429 || !json) throw unavailable();
    if (!res.ok || !json.status) {
      throw new AppError(
        'PAYMENT_FAILED',
        402,
        'Paystack could not complete that. Nothing was charged.',
      );
    }
    return json;
  }
}

const MAX_429_RETRIES = 4;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const card = (a: PaystackAuthorization): SavedCard => ({
  code: a.authorization_code,
  reusable: a.reusable,
  brand: a.brand ? a.brand[0]!.toUpperCase() + a.brand.slice(1) : 'Card',
  last4: a.last4,
  expires: `${String(a.exp_month).padStart(2, '0')}/${String(a.exp_year).slice(-2)}`,
});

const unavailable = () =>
  new AppError(
    'PAYMENT_FAILED',
    502,
    "Paystack isn't responding. Nothing was charged; try again in a minute.",
  );
