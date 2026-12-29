// Browser checks ask whether a key is in the e2e stack's bucket (lib/stack.mjs `stored`). Prints
// its size, or "none". Refuses any bucket but the e2e one on the local Garage.
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { isNotFound } from '../../src/storage/s3.js';
import { LOCAL_S3, localClient } from './local-s3.js';

const bucket = process.env.STORAGE_S3_BUCKET;
if (process.env.STORAGE_S3_ENDPOINT !== LOCAL_S3.endpoint || bucket !== 'gaskiya-e2e-docs') {
  throw new Error("Refusing: not the e2e stack's local bucket");
}
const key = process.argv[2]!;
try {
  const head = await localClient(bucket).send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  console.log(String(head.ContentLength));
} catch (e) {
  if (!isNotFound(e)) throw e;
  console.log('none');
}
