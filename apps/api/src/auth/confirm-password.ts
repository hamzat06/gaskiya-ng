import { AppError } from '../common/http/app-error.js';
import { type LimitsService, MAX_CODE_ATTEMPTS } from './limits.service.js';
import type { PasswordsService } from './passwords.service.js';

/**
 * Asking for the password again before something serious (changing email or password, closing an
 * account or a firm). 5 wrong tries in 15 minutes pause it, so a stolen session can't be used to
 * guess the password. `field` is the form field the error is shown on.
 */
export async function confirmPassword(
  deps: { limits: LimitsService; passwords: PasswordsService },
  user: { id: string; passwordHash: string | null },
  password: string,
  field: string,
): Promise<void> {
  const key = `confirm-password:${user.id}`;
  if ((await deps.limits.attempts(key)) >= MAX_CODE_ATTEMPTS) {
    throw new AppError(
      'RATE_LIMITED',
      429,
      'Too many wrong passwords. Wait 15 minutes, then try again.',
    );
  }
  if (!(await deps.passwords.check(password, user.passwordHash))) {
    await deps.limits.failAttempt(key, 15 * 60);
    throw new AppError('INVALID_CREDENTIALS', 400, 'That password is not right.', {
      [field]: ['That password is not right.'],
    });
  }
  await deps.limits.resetAttempts(key);
}
