import Image from 'next/image';
import { cn } from '@/lib/utils';

/**
 * A product screenshot in a light browser frame. Screenshots come from a demo firm with made-up
 * people and cases (public/marketing). `crop` shows only the top part of a tall capture.
 */
export function Shot({
  src,
  alt,
  crop,
  preload,
  className,
}: {
  src: string;
  alt: string;
  /** Visible height as a share of the width, e.g. 0.45. Omit for the whole 16:10 image. */
  crop?: number;
  /** The page's largest image: preloaded at high priority. Otherwise loaded when scrolled near. */
  preload?: boolean;
  className?: string;
}) {
  return (
    <figure
      className={cn(
        'overflow-hidden rounded-xl border border-border-strong bg-card shadow-[0_24px_60px_-24px_rgb(1_40_33/0.45)]',
        className,
      )}
    >
      <div aria-hidden className="flex h-7 items-center gap-1.5 border-b border-border px-3">
        <span className="size-2.5 rounded-full bg-[#e5e1d6]" />
        <span className="size-2.5 rounded-full bg-[#e5e1d6]" />
        <span className="size-2.5 rounded-full bg-[#e5e1d6]" />
      </div>
      <div className="relative" style={{ aspectRatio: crop ? `1 / ${crop}` : '16 / 10' }}>
        <Image
          src={src}
          alt={alt}
          fill
          preload={preload}
          fetchPriority={preload ? 'high' : undefined}
          sizes="(min-width: 1152px) 1100px, 100vw"
          className="object-cover object-top"
        />
      </div>
    </figure>
  );
}

/** A phone screenshot in a simple rounded frame. */
export function PhoneShot({
  src,
  alt,
  preload,
  className,
}: {
  src: string;
  alt: string;
  /** The page's largest image: preloaded at high priority. Otherwise loaded when scrolled near. */
  preload?: boolean;
  className?: string;
}) {
  return (
    <figure
      className={cn(
        'overflow-hidden rounded-[2rem] border-[6px] border-evergreen bg-card shadow-[0_24px_60px_-24px_rgb(1_40_33/0.55)]',
        className,
      )}
    >
      <div className="relative aspect-[390/700]">
        <Image
          src={src}
          alt={alt}
          fill
          sizes="320px"
          preload={preload}
          fetchPriority={preload ? 'high' : undefined}
          className="object-cover object-top"
        />
      </div>
    </figure>
  );
}
