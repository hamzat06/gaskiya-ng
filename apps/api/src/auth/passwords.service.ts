import { hash, verify } from '@node-rs/argon2';
import { Injectable, type OnModuleInit } from '@nestjs/common';

// argon2id (OWASP 2024 minimums are m=19 MiB, t=2; we go a little above).
const OPTIONS = { memoryCost: 19_456, timeCost: 3, parallelism: 1 } as const;

@Injectable()
export class PasswordsService implements OnModuleInit {
  /** Verified against when an account doesn't exist, so timing matches a real check. */
  private dummyHash = '';

  async onModuleInit() {
    this.dummyHash = await hash('not-a-real-password-just-for-timing', OPTIONS);
  }

  hash(password: string): Promise<string> {
    return hash(password, OPTIONS);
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
