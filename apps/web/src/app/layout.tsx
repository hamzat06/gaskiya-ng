import type { Metadata, Viewport } from 'next';
import { Inter, Outfit } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const outfit = Outfit({ subsets: ['latin'], variable: '--font-outfit' });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_WEB_URL ?? 'https://gaskiya.ng'),
  title: { default: 'Gaskiya', template: '%s · Gaskiya' },
  description: 'Practice management for Nigerian law firms',
  openGraph: { siteName: 'Gaskiya', locale: 'en_NG', type: 'website' },
  twitter: { card: 'summary_large_image' },
  // Installed on an iPhone home screen (push there needs it installed).
  appleWebApp: { capable: true, title: 'Gaskiya', statusBarStyle: 'default' },
};

export const viewport: Viewport = { themeColor: '#012821' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-NG" className={`${inter.variable} ${outfit.variable}`}>
      {/* Browser extensions (e.g. ColorZilla) add attributes to <body> before React loads. */}
      <body suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
