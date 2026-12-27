import 'dotenv/config';
import { rekeyAuthenticatorKeys } from '../auth/totp-rekey.js';
import { env } from '../config/env.js';
import { createBaseClient } from '../prisma/prisma.factory.js';

/**
 * `pnpm --filter api totp:rekey` (or `node dist/src/cli/totp-rekey.js` on the server).
 * Prints counts only: never a key or a user.
 */
async function main() {
  const prisma = createBaseClient(env().DATABASE_URL);
  try {
    const r = await rekeyAuthenticatorKeys(prisma);
    console.log(
      `Authenticator keys: ${r.moved} moved to the current key, ${r.current} already on it, ${r.unreadable} unreadable.`,
    );
    if (r.unreadable) {
      console.error(
        'Some keys could not be read with TOTP_ENCRYPTION_KEY or TOTP_ENCRYPTION_KEY_PREVIOUS. Keep the old key until this shows 0.',
      );
      process.exitCode = 1;
    } else if (env().TOTP_ENCRYPTION_KEY_PREVIOUS) {
      console.log(
        'All keys are on the current key. You can now remove TOTP_ENCRYPTION_KEY_PREVIOUS.',
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main();
