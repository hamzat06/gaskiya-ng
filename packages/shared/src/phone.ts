import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { z } from 'zod';

/**
 * Accepts Nigerian numbers in any usual form (0803…, 803…, 234803…, +234 803 …) and other
 * countries with a + prefix. Always produces E.164 (+234…).
 */
export function toE164(input: string): string | null {
  const parsed = parsePhoneNumberFromString(input.trim(), 'NG');
  return parsed?.isValid() ? parsed.number : null;
}

export const PhoneNumber = z
  .string()
  .trim()
  .min(7, 'Enter a phone number')
  .max(25)
  .transform((v, ctx) => {
    const e164 = toE164(v);
    if (!e164) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number, like 0803 123 4567' });
      return z.NEVER;
    }
    return e164;
  });
