import { CONTACTS } from '@gaskiya/shared';
import { AppError } from '../common/http/app-error.js';
import type { PaymentsDriver } from './payments.types.js';

/** What anyone trying to pay is told while online payment isn't open. */
export const PAYMENTS_CLOSED_MESSAGE = `Paying online isn't open yet. Your free trial can be extended until it is: email ${CONTACTS.billing}.`;

const closed = () => new AppError('PAYMENTS_UNAVAILABLE', 503, PAYMENTS_CLOSED_MESSAGE);

/**
 * PAYMENTS_DRIVER=off (30 Dec 2026): production before Paystack live mode is approved. Nothing
 * can be bought: every call that would reach a provider is refused, webhooks are never trusted,
 * and the lists of known plan codes are empty, so the daily jobs find nothing to check. Firms stay
 * on their trials (the console extends them). Setting the live key turns payments on.
 */
export class OffPaymentsDriver implements PaymentsDriver {
  readonly name = 'off' as const;
  readonly testMode = false;

  planCode(): Promise<string> {
    throw closed();
  }
  knownPlanCodes(): Promise<Set<string>> {
    return Promise.resolve(new Set());
  }
  packPlanCode(): Promise<string> {
    throw closed();
  }
  knownPackCodes(): Promise<Set<string>> {
    return Promise.resolve(new Set());
  }
  initialize(): Promise<{ url: string }> {
    throw closed();
  }
  verify(): Promise<never> {
    throw closed();
  }
  chargeCard(): Promise<'success' | 'failed'> {
    throw closed();
  }
  createSubscription(): Promise<{ code: string; emailToken: string }> {
    throw closed();
  }
  disableSubscription(): Promise<void> {
    throw closed();
  }
  customerId(): Promise<number> {
    throw closed();
  }
  subscriptionsOf(): Promise<never[]> {
    return Promise.resolve([]);
  }
  nextPaymentDate(): Promise<Date | null> {
    throw closed();
  }
  verifySignature(): boolean {
    return false;
  }
}
