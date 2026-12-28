import type { MetadataRoute } from 'next';

/**
 * The installable app (decided 28 Dec 2026). Served on every address: installed from a firm's
 * address ({slug}.gaskiya.ng), the app opens that firm.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Gaskiya',
    short_name: 'Gaskiya',
    description: 'Practice management for Nigerian law firms',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#F7F5EE',
    theme_color: '#012821',
    icons: [
      { src: '/app/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/app/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/app/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
