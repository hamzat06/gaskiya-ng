import { hash, verify } from '@node-rs/argon2';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Errors } from '../common/http/app-error.js';
import { env } from '../config/env.js';
import { isKnownTestPassword } from './test-passwords.js';

// argon2id (OWASP 2024 minimums are m=19 MiB, t=2; we go a little above).
const OPTIONS = { memoryCost: 19_456, timeCost: 3, parallelism: 1 } as const;

@Injectable()
export class PasswordsService implements OnModuleInit {
  /** Verified against when an account doesn't exist, so timing matches a real check. */
  private dummyHash = '';

  async onModuleInit() {
    this.dummyHash = await hash('not-a-real-password-just-for-timing', OPTIONS);
  }

  /**
   * Production refuses the known test passwords wherever someone chooses a password (decided
   * 28 Dec 2026), so no real account can trip the startup check. Tests flip this on to check it.
   */
  refuseTestPasswords = env().NODE_ENV === 'production';

  hash(password: string): Promise<string> {
    return hash(password, OPTIONS);
  }

  /** Call before anything else is spent (a reset code, an invite). `field` names the form field. */
  assertAllowed(password: string, field = 'password'): void {
    if (this.refuseTestPasswords && isKnownTestPassword(password)) {
      throw Errors.validation({ [field]: ['Choose a different password.'] });
    }
  }

  /** A newly chosen password: refused if it's a test password here, else hashed and flagged. */
  async hashNew(
    password: string,
    field = 'password',
  ): Promise<{ passwordHash: string; usesTestPassword: boolean }> {
    this.assertAllowed(password, field);
    return {
      passwordHash: await this.hash(password),
      usesTestPassword: isKnownTestPassword(password),
    };
  }

  /** Always does one argon2 verification, whether or not there is a stored hash. */
  async check(password: string, stored: string | null | undefined): Promise<boolean> {
    if (!this.dummyHash) await this.onModuleInit();
    try {
      const ok = await verify(stored ?? this.dummyHash, password);
      return Boolean(stored) && ok;
    } catch {
      return false;
    }
  }
}
