// `pnpm e2e:reset` runs this: empties the browser-check stack's buckets on the local Garage.
// Refuses any other bucket or address: only the e2e stack writes there, and every file in them
// belonged to a row the reset just dropped.
import { freshBucket, LOCAL_S3 } from './local-s3.js';

const buckets = ['gaskiya-e2e-docs', 'gaskiya-e2e-backups'];
const endpoint = process.env.STORAGE_S3_ENDPOINT;
if (endpoint !== LOCAL_S3.endpoint || !buckets.includes(process.env.STORAGE_S3_BUCKET ?? '')) {
  throw new Error(`Refusing: not the e2e stack's local bucket (${endpoint})`);
}
for (const b of buckets) await freshBucket(b);
console.log(`Emptied ${buckets.join(', ')}`);
