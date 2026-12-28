import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Your case update',
  robots: { index: false, follow: false },
};

export default function CaseUpdateLayout({ children }: { children: React.ReactNode }) {
  return children;
}
