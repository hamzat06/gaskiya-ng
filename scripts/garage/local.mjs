// The local Garage's address, key and buckets: apps/api/test/helpers/local-s3.json (one copy,
// shared with the API tests). Local and CI only.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const LOCAL_S3 = JSON.parse(
  readFileSync(join(here, '../../apps/api/test/helpers/local-s3.json'), 'utf8'),
);
