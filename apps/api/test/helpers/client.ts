import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';

let ipCounter = 1;

/** Parses one Set-Cookie header into name, value and lower-cased attributes. */
export function parseSetCookie(header: string) {
  const [pair, ...attrs] = header.split(';').map((s) => s.trim());
  const eq = pair!.indexOf('=');
  const name = pair!.slice(0, eq);
  const value = decodeURIComponent(pair!.slice(eq + 1));
  const attributes: Record<string, string | true> = {};
  for (const a of attrs) {
    const i = a.indexOf('=');
    if (i === -1) attributes[a.toLowerCase()] = true;
    else attributes[a.slice(0, i).toLowerCase()] = a.slice(i + 1);
  }
  return { name, value, attributes };
}

/**
 * A browser-like client: keeps the API's cookies (the test host doesn't match the cookie domain,
 * so supertest's own jar would drop them), sends the firm subdomain header, and uses its own IP
 * so rate limits in one test don't spill into another.
 */
export class Client {
  readonly cookies = new Map<string, string>();
  readonly ip = `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter++ & 255}`;
  slug?: string;
  last?: Response;
  /** Extra headers on every request (e.g. x-gsk-account). */
  readonly headers: Record<string, string> = {};

  constructor(private readonly app: INestApplication) {}

  forFirm(slug: string | undefined): this {
    this.slug = slug;
    return this;
  }

  async send(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
  ): Promise<Response> {
    let r = request(this.app.getHttpServer())[method](path).set('X-Forwarded-For', this.ip);
    if (this.cookies.size) {
      r = r.set(
        'Cookie',
        [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; '),
      );
    }
    if (this.slug) r = r.set('x-firm-slug', this.slug);
    for (const [k, v] of Object.entries(this.headers)) r = r.set(k, v);
    const res = body ? await r.send(body) : await r;
    this.absorb(res);
    this.last = res;
    return res;
  }

  /** A multipart upload: text fields plus one file under "file" (or none). */
  async upload(
    path: string,
    fields: Record<string, string>,
    file?: { name: string; data: Buffer },
  ): Promise<Response> {
    let r = request(this.app.getHttpServer())
      .post(path)
      .set('X-Forwarded-For', this.ip)
      .set('x-gaskiya-upload', '1');
    if (this.cookies.size)
      r = r.set(
        'Cookie',
        [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; '),
      );
    if (this.slug) r = r.set('x-firm-slug', this.slug);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    if (file) r = r.attach('file', file.data, file.name);
    const res = await r;
    this.absorb(res);
    this.last = res;
    return res;
  }

  /** A GET whose body is a file (an Excel download): res.body is a Buffer. */
  async download(path: string): Promise<Response> {
    let r = request(this.app.getHttpServer())
      .get(path)
      .set('X-Forwarded-For', this.ip)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    if (this.cookies.size)
      r = r.set(
        'Cookie',
        [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; '),
      );
    if (this.slug) r = r.set('x-firm-slug', this.slug);
    const res = await r;
    this.last = res;
    return res;
  }

  get = (path: string) => this.send('get', path);
  post = (path: string, body?: object) => this.send('post', path, body);
  put = (path: string, body?: object) => this.send('put', path, body);
  patch = (path: string, body?: object) => this.send('patch', path, body);
  delete = (path: string) => this.send('delete', path);

  private absorb(res: Response) {
    const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
    for (const header of raw ?? []) {
      const { name, value, attributes } = parseSetCookie(header);
      const expired =
        !value ||
        attributes['max-age'] === '0' ||
        (typeof attributes.expires === 'string' && new Date(attributes.expires) < new Date());
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  setCookieHeaders(): string[] {
    return (this.last?.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  }
}

/** Decodes a JWT payload without verifying it (tests only). */
export function jwtPayload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
}
