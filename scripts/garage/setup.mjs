// `pnpm storage:setup`: makes the local Garage (docker-compose.yml) ready, through its admin API.
// Idempotent: run it as often as you like (`pnpm dev`, `pnpm dev:e2e` and CI run it first).
// - one node, given a layout;
// - the local access key below, allowed to create buckets (the API tests make one per worker);
// - the dev and browser-check buckets, private (Garage has no anonymous access at all).
// Local and CI only: staging and production use Cloudflare R2, and the API refuses any other
// endpoint there (apps/api/src/config/env.ts).
import { LOCAL_S3 } from './local.mjs';

const ADMIN = process.env.GARAGE_ADMIN_URL ?? 'http://127.0.0.1:3903';
const TOKEN = 'gaskiya-local-garage-admin';

async function call(path, body) {
  const res = await fetch(`${ADMIN}/v2/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, json: text ? JSON.parse(text) : null };
}
async function must(path, body) {
  const r = await call(path, body);
  if (!r.ok) throw new Error(`Garage ${path}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}

/** Garage takes a few seconds to answer after `docker compose up`. */
async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await call('GetClusterStatus');
      if (r.ok) return r.json;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Garage's admin API (${ADMIN}) didn't answer: is docker compose up?`);
}

const status = await waitUp();
if (!status.nodes.some((n) => n.role)) {
  const node = status.nodes[0];
  await must('UpdateClusterLayout', {
    roles: [{ id: node.id, zone: 'local', capacity: 10 * 1024 ** 3, tags: [] }],
  });
  const layout = await must('GetClusterLayout');
  await must('ApplyClusterLayout', { version: layout.version + 1 });
}

const key = await call(`GetKeyInfo?id=${LOCAL_S3.accessKeyId}`);
if (!key.ok) {
  await must('ImportKey', {
    accessKeyId: LOCAL_S3.accessKeyId,
    secretAccessKey: LOCAL_S3.secretAccessKey,
    name: 'gaskiya-local',
  });
}
await must(`UpdateKey?id=${LOCAL_S3.accessKeyId}`, { allow: { createBucket: true } });

for (const name of LOCAL_S3.buckets) {
  let info = await call(`GetBucketInfo?globalAlias=${name}`);
  if (!info.ok) info = { json: await must('CreateBucket', { globalAlias: name }) };
  await must('AllowBucketKey', {
    bucketId: info.json.id,
    accessKeyId: LOCAL_S3.accessKeyId,
    permissions: { read: true, write: true, owner: true },
  });
}
console.log(`Local storage ready: ${LOCAL_S3.endpoint} (${LOCAL_S3.buckets.join(', ')})`);
