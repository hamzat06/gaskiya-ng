import type { PackKey, PlanKey } from './plan-codes.js';

export interface SavedCard {
  /** Paystack authorization_code: charges this card again. */
  code: string;
  reusable: boolean;
  brand: string;
  last4: string;
  /** "12/30" */
  expires: string;
}

/** A subscription as the provider has it, whether or not we have it on record. */
export interface ProviderSubscription {
  code: string;
  emailToken: string;
  planCode: string;
  /** Paystack: active, attention, non-renewing, complete, cancelled. */
  status: string;
  nextPaymentDate: Date | null;
  createdAt: Date;
}

/**
 * Will Paystack still charge it? "attention" is a payment problem Paystack keeps retrying, so it
 * counts. A status we don't know also counts: for spotting a double charge, assuming a
 * subscription can charge is the safe side (stopping a dead one is harmless).
 */
const NOT_LIVE = new Set(['non-renewing', 'complete', 'completed', 'cancelled']);
export const isLive = (status: string) => !NOT_LIVE.has(status);

export interface VerifiedCharge {
  status: 'success' | 'failed' | 'pending';
  amountKobo: number;
  customerCode: string | null;
  /** Paystack's numeric customer id (listing subscriptions filters by it). */
  customerId: number | null;
  email: string | null;
  card: SavedCard | null;
}

/**
 * The one place that talks to the payment provider (CLAUDE.md: outside services sit behind one
 * service each). Three drivers: Paystack, a fake for tests and local runs without a key, and
 * "off" while online payment isn't open (every call refused).
 */
export interface PaymentsDriver {
  readonly name: 'paystack' | 'fake' | 'off';
  readonly testMode: boolean;
  /**
   * The provider's recurring plan for this plan, interval and price tier (full, or founding at 50% or 25% off): the code
   * from PAYSTACK_PLAN_* when set, else found by name, else created.
   */
  planCode(key: PlanKey): Promise<string>;
  /**
   * Every plan code Gaskiya's plans use with this provider (all plans, intervals and tiers).
   * Never creates a plan. `fresh` reloads the provider's list first (a plan made since).
   * The renewal guard uses it to look only at plan subscriptions, never anything else.
   */
  knownPlanCodes(opts?: { fresh?: boolean }): Promise<Set<string>>;
  /**
   * The provider's recurring plan for a storage pack (SPEC "Storage packs"): PAYSTACK_PACK_* when
   * set, else found by name, else created. Packs are never discounted.
   */
  packPlanCode(key: PackKey): Promise<string>;
  /** Every storage pack plan code, like knownPlanCodes. Never creates a plan. */
  knownPackCodes(opts?: { fresh?: boolean }): Promise<Set<string>>;
  /** Starts a card checkout; returns where to send the person. */
  initialize(p: {
    email: string;
    amountKobo: number;
    reference: string;
    callbackUrl: string;
    metadata: Record<string, string>;
  }): Promise<{ url: string }>;
  verify(reference: string): Promise<VerifiedCharge>;
  /** Charges a saved card now (upgrade difference). */
  chargeCard(p: {
    email: string;
    authorizationCode: string;
    amountKobo: number;
    reference: string;
    metadata: Record<string, string>;
  }): Promise<'success' | 'failed'>;
  /** A recurring subscription that first charges on `startDate`, on the saved card. */
  createSubscription(p: {
    customerCode: string;
    planCode: string;
    authorizationCode: string;
    startDate: Date;
  }): Promise<{ code: string; emailToken: string }>;
  /** Stops renewals. Safe to call for one already disabled. */
  disableSubscription(p: { code: string; emailToken: string }): Promise<void>;
  /** The numeric id of a customer, for records saved before we kept it. */
  customerId(customerCode: string): Promise<number>;
  /** Every subscription of the customer, all pages, any status. */
  subscriptionsOf(customerId: number): Promise<ProviderSubscription[]>;
  /** The provider's next charge date for a subscription, for renewals. */
  nextPaymentDate(code: string): Promise<Date | null>;
  /** Paystack signs webhooks with HMAC-SHA512 of the raw body. */
  verifySignature(rawBody: Buffer, signature: string | undefined): boolean;
}
