import { z } from 'zod';
import { Email } from './auth.js';
import { optionalPhone } from './cases.js';

/**
 * "Talk to us" about Enterprise (decided 28 Dec 2026): a short form on the pricing table and on
 * Settings → Billing. The API saves it and emails hello@. Nothing is emailed to the address typed in.
 */
export const FIRM_SIZES = ['31-50', '51-100', '100+'] as const;
export const FirmSize = z.enum(FIRM_SIZES);
export type FirmSize = z.infer<typeof FirmSize>;
export const FIRM_SIZE_LABEL: Record<FirmSize, string> = {
  '31-50': '31 to 50 people',
  '51-100': '51 to 100 people',
  '100+': 'More than 100 people',
};

export const EnterpriseEnquiryBody = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(120, 'Keep this under 120 characters'),
  firmName: z
    .string()
    .trim()
    .min(2, 'Enter your firm’s name')
    .max(160, 'Keep this under 160 characters'),
  email: Email,
  phone: optionalPhone,
  firmSize: FirmSize,
  message: z
    .string()
    .trim()
    .max(2000, 'Keep this under 2,000 characters')
    .nullish()
    .transform((v) => v || null),
  /** Left empty by people; bots fill it in. A filled one is accepted and quietly dropped. */
  website: z.string().max(500).optional(),
});
export type EnterpriseEnquiryBody = z.input<typeof EnterpriseEnquiryBody>;

export const EnterpriseEnquiryResponse = z.object({ received: z.literal(true) });
export type EnterpriseEnquiryResponse = z.infer<typeof EnterpriseEnquiryResponse>;
