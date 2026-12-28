import type { PlanKey } from './plan-codes.js';

export interface SavedCard {
  /** Paystack authorization_code: charges this card again. */
  code: string;
  reusable: boolean;
  brand: string;
  last4: string;
  /** "12/30" */
  expires: string;
}

export interface VerifiedCharge {
  status: 'success' | 'failed' | 'pending';
  amountKobo: number;
  customerCode: string | null;
  email: string | null;
  card: SavedCard | null;
}

/**
 * The one place that talks to the payment provider (CLAUDE.md: outside services sit behind one
 * service each). Two drivers: Paystack, and a fake for tests and local runs without a key.
 */
export interface PaymentsDriver {
  readonly name: 'paystack' | 'fake';
  readonly testMode: boolean;
  /**
   * The provider's recurring plan for this plan, interval and price (full or founding): the code
   * from PAYSTACK_PLAN_* when set, else found by name, else created.
   */
  planCode(key: PlanKey): Promise<string>;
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
  /** The provider's next charge date for a subscription, for renewals. */
  nextPaymentDate(code: string): Promise<Date | null>;
  /** Paystack signs webhooks with HMAC-SHA512 of the raw body. */
  verifySignature(rawBody: Buffer, signature: string | undefined): boolean;
}
