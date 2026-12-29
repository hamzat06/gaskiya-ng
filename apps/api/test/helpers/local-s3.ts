// Runs a test file on the s3 storage driver against the local Garage (docker-compose.yml,
// `pnpm storage:setup`), in a bucket of this worker's own, emptied first. Call it at the top of
// the file, before the app is created (env() is read once per file).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  type S3Client,
} from '@aws-sdk/client-s3';
import { s3Client } from '../../src/storage/s3.js';

export const LOCAL_S3 = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'local-s3.json'), 'utf8'),
) as { endpoint: string; accessKeyId: string; secretAccessKey: string };

/** A client for one of the local Garage's buckets. */
export function localClient(bucket: string): S3Client {
  return s3Client({ ...LOCAL_S3, bucket });
}

/** Makes the bucket if needed and deletes everything in it. */
export async function freshBucket(bucket: string): Promise<S3Client> {
  const client = localClient(bucket);
  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  } catch (e) {
    const name = (e as { name?: string }).name;
    if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') throw e;
  }
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
    );
    for (const o of page.Contents ?? [])
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: o.Key! }));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return client;
}

/** This worker's documents bucket, set as the storage driver for the rest of the file. */
export async function useLocalS3Storage(): Promise<string> {
  const bucket = `gaskiya-test-w${process.env.VITEST_POOL_ID ?? '1'}-docs`;
  await freshBucket(bucket);
  Object.assign(process.env, {
    STORAGE_DRIVER: 's3',
    STORAGE_S3_ENDPOINT: LOCAL_S3.endpoint,
    STORAGE_S3_BUCKET: bucket,
    STORAGE_S3_ACCESS_KEY_ID: LOCAL_S3.accessKeyId,
    STORAGE_S3_SECRET_ACCESS_KEY: LOCAL_S3.secretAccessKey,
  });
  return bucket;
}
