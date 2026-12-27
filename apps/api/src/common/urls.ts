import { env } from '../config/env.js';

/** https://{slug}.gaskiya.ng/path (or the local equivalent), for links in emails and messages. */
export function firmUrl(slug: string, path: string): string {
  const url = new URL(env().WEB_BASE_URL);
  url.hostname = `${slug}.${url.hostname}`;
  url.pathname = path;
  return url.toString();
}
