/**
 * For failed-job errors on the console (decided 28 Dec 2026): the first line only, with emails,
 * phone numbers, long digit runs, tokens and URL query strings hidden. Short words and UUIDs stay,
 * so the message still says what went wrong.
 */
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

export function redactError(message: string | undefined | null, max = 200): string {
  const first = (message ?? '').split('\n')[0]!.trim();
  const uuids: string[] = [];
  let s = first.replace(UUID, (m) => `\uE000${uuids.push(m) - 1}\uE000`);
  s = s
    // URLs: keep scheme, host and path; the query string and fragment go.
    .replace(/\b(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi, '$1?[hidden]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    // Bearer/JWT-like and long base64/hex runs: tokens, keys, signatures.
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[token]')
    .replace(/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]+/g, '[token]')
    .replace(/(?<![A-Za-z0-9])[A-Za-z0-9_\-+/=]{24,}(?![A-Za-z0-9])/g, (m) =>
      /[0-9]/.test(m) && /[A-Za-z]/.test(m) ? '[token]' : m,
    )
    // Phone numbers and any run of 5+ digits (account numbers, codes, card digits).
    .replace(/(?:\+\d|\b0)[\d\s-]{6,}\d/g, '[number]')
    .replace(/\d{5,}/g, '[number]');
  s = s.replace(/\uE000(\d+)\uE000/g, (_, i: string) => uuids[Number(i)]!);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
