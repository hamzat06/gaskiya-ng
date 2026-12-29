import { FoundingPlacesResponse } from '@gaskiya/shared';
import { API_URL } from './urls';

/**
 * Public-site settings (decided 29 Dec 2026), read on the server when a marketing page is built
 * (they rebuild every 5 minutes). Each is hidden while empty: nothing invented is ever shown.
 */
export interface SiteSettings {
  /** Footer, privacy policy and terms: the company behind Gaskiya. */
  company: { name: string; rcNumber: string | null; address: string | null } | null;
  /** "Ask us on WhatsApp": a wa.me link from SUPPORT_WHATSAPP_NUMBER. */
  whatsappUrl: string | null;
  /** "Watch demo": an https link. */
  demoVideoUrl: string | null;
  /** Umami Cloud website id: the visit counter, public marketing pages only. */
  umamiWebsiteId: string | null;
}

const value = (name: string) => process.env[name]?.trim() || null;

export function siteSettings(): SiteSettings {
  const name = value('COMPANY_NAME');
  const digits = value('SUPPORT_WHATSAPP_NUMBER')?.replace(/\D/g, '') ?? '';
  const video = value('DEMO_VIDEO_URL');
  const umami = value('UMAMI_WEBSITE_ID');
  return {
    company: name
      ? { name, rcNumber: value('COMPANY_RC_NUMBER'), address: value('COMPANY_ADDRESS') }
      : null,
    // An international number, e.g. +234 803 123 4567 → wa.me/2348031234567.
    whatsappUrl: digits.length >= 10 ? `https://wa.me/${digits}` : null,
    demoVideoUrl: video && /^https:\/\//.test(video) ? video : null,
    umamiWebsiteId: umami && /^[0-9a-f-]{36}$/i.test(umami) ? umami : null,
  };
}

/** Places left in the founding offer; null when it isn't public, is full, or the API can't say. */
export async function foundingPlacesLeft(): Promise<number | null> {
  try {
    const res = await fetch(`${API_URL}/public/founding-places`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const { placesLeft } = FoundingPlacesResponse.parse(await res.json());
    return placesLeft && placesLeft > 0 ? placesLeft : null;
  } catch {
    return null;
  }
}

/** Quotes from firms using Gaskiya. The section is hidden while this is empty. */
export const TESTIMONIALS: readonly {
  quote: string;
  name: string;
  role: string;
  firm: string;
}[] = [];
