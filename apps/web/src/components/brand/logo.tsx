import Image from 'next/image';
import { cn } from '@/lib/utils';

/**
 * The approved Gaskiya mark (G monogram with gold sparkle) and the tracked GASKIYA wordmark.
 * The mark is cream and emerald, so it always sits on evergreen; on light pages it gets an
 * evergreen tile. Source files: public/brand (from Gaskiya_Official_Logo_Package).
 */
export function Logo({
  surface = 'dark',
  size = 'md',
  showDescriptor = false,
  className,
  wordmarkClassName,
}: {
  /** dark: on an evergreen background. light: on ivory or white. */
  surface?: 'dark' | 'light';
  size?: 'sm' | 'md' | 'lg';
  showDescriptor?: boolean;
  className?: string;
  /** Extra classes for the wordmark, e.g. to hide it on very narrow screens. */
  wordmarkClassName?: string;
}) {
  const px = { sm: 28, md: 36, lg: 48 }[size];
  const text = { sm: 'text-base', md: 'text-lg', lg: 'text-2xl' }[size];
  const mark = (
    <Image
      src="/brand/gaskiya-icon-128.png"
      alt=""
      width={px}
      height={px}
      priority
      className="shrink-0"
    />
  );
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      {surface === 'light' ? (
        <span className="inline-flex items-center justify-center rounded-md bg-evergreen p-1">
          {mark}
        </span>
      ) : (
        mark
      )}
      <span className={cn('flex flex-col leading-none', wordmarkClassName)}>
        <span
          className={cn(
            'font-display font-medium uppercase tracking-[0.22em]',
            text,
            surface === 'dark' ? 'text-ivory' : 'text-evergreen',
          )}
        >
          Gaskiya
        </span>
        {showDescriptor ? (
          <span
            className={cn(
              'mt-1 text-[0.6rem] uppercase tracking-[0.2em]',
              // Gold is decoration only, and only on evergreen (CLAUDE.md brand rules).
              surface === 'dark' ? 'text-champagne' : 'text-muted-foreground',
            )}
          >
            Legal practice management
          </span>
        ) : null}
      </span>
      <span className="sr-only">Gaskiya</span>
    </span>
  );
}
