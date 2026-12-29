// The whole documents spec (upload, open and download links, delete, Trash and Empty Trash,
// storage limits) again, on the s3 driver against the local Garage (decided 30 Dec 2026: R2 on
// staging and production).
import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { afterAll, expect } from 'vitest';
import { env } from '../../src/config/env.js';
import { localClient, useLocalS3Storage } from '../helpers/local-s3.js';

const bucket = await useLocalS3Storage();
await import('./documents.spec.js');

afterAll(async () => {
  // It really ran on the bucket: the documents spec's files are there (none in the local folder).
  expect(env().STORAGE_DRIVER).toBe('s3');
  const page = await localClient(bucket).send(new ListObjectsV2Command({ Bucket: bucket }));
  expect(page.KeyCount).toBeGreaterThan(0);
});
