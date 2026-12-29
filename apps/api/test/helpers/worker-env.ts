// Runs in each worker before every test file (vitest.config.ts setupFiles): points the file at
// this worker's database, Redis prefix and file folder (see workers.ts).
import { workerDatabaseUrl } from './workers.js';

const worker = process.env.VITEST_POOL_ID ?? '1';
process.env.DATABASE_URL = workerDatabaseUrl(process.env.TEST_DATABASE_URL!, worker);
process.env.REDIS_PREFIX = `gaskiya-test-w${worker}`;
process.env.STORAGE_LOCAL_DIR = `.storage-test/w${worker}`;
