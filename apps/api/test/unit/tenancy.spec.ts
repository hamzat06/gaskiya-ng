import { FirmSlug, parseFirmSlug } from '@gaskiya/shared';
import { describe, expect, it } from 'vitest';

describe('parseFirmSlug', () => {
  const base = 'gaskiya.ng';
  it.each([
    ['myfirm.gaskiya.ng', 'myfirm'],
    ['MyFirm.Gaskiya.NG', 'myfirm'],
    ['myfirm.gaskiya.ng:3000', 'myfirm'],
    ['myfirm.gaskiya.ng.', 'myfirm'],
    ['test1.gaskiya.ng', 'test1'],
    ['gaskiya.ng', null],
    ['www.gaskiya.ng', null],
    ['api.gaskiya.ng', null],
    ['a.b.gaskiya.ng', null],
    ['myfirm.evil.ng', null],
    ['gaskiya.ng.evil.com', null],
    ['evilgaskiya.ng', null],
    ['', null],
    [null, null],
  ])('%s -> %s', (host, expected) => {
    expect(parseFirmSlug(host, base)).toBe(expected);
  });
});

describe('FirmSlug', () => {
  it.each(['abc', 'my-firm', 'firm2025', 'a'.repeat(30)])('accepts %s', (s) => {
    expect(FirmSlug.safeParse(s).success).toBe(true);
  });
  it.each(['ab', 'a'.repeat(31), '-firm', 'firm-', 'My-Firm', 'my_firm', 'my firm', 'www', 'api'])(
    'rejects %s',
    (s) => {
      expect(FirmSlug.safeParse(s).success).toBe(false);
    },
  );
});
