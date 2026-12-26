const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Removes the query string and masks path segments that look like secrets (invite or reset tokens
 * in links). UUIDs and short words stay, so paths remain readable.
 */
export function safePath(url: string): string {
  const path = url.split('?')[0]!.split('#')[0]!;
  return path
    .split('/')
    .map((seg) => (seg.length >= 20 && !UUID.test(seg) ? ':redacted' : seg))
    .join('/');
}

/** Only these request headers are ever stored. */
export const SAFE_HEADERS = [
  'content-type',
  'content-length',
  'user-agent',
  'x-firm-slug',
  'referer',
];

export function pickSafeHeaders(headers: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of SAFE_HEADERS) {
    const v = headers[h];
    if (typeof v === 'string') out[h] = h === 'referer' ? safePath(v) : v.slice(0, 300);
  }
  return out;
}

/** SQL from Prisma uses $1 placeholders; we keep the text and never the parameter values. */
export function safeSql(sql: string): string {
  return sql.length > 4000 ? `${sql.slice(0, 4000)}…` : sql;
}
