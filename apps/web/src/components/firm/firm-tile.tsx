import { textOnColour } from '@gaskiya/shared';
import { API_URL } from '@/lib/urls';
import { cn } from '@/lib/utils';

/**
 * The firm's own mark: its logo, or its initial on its brand colour (decision 4, 2 Jan). Gaskiya's
 * colours stay everywhere else. `surface` is what the tile sits on.
 */
export function FirmTile({
  name,
  logoUrl,
  brandColour,
  size = 'md',
  surface = 'dark',
  className,
}: {
  name: string;
  logoUrl?: string | null;
  brandColour?: string | null;
  size?: 'md' | 'lg';
  surface?: 'dark' | 'light';
  className?: string;
}) {
  const box = cn(
    'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg font-display font-semibold',
    size === 'lg' ? 'size-16 text-2xl' : 'size-9 text-sm',
    className,
  );
  if (logoUrl)
    return (
      <span className={cn(box, 'bg-white p-0.5', surface === 'light' && 'border border-border')}>
        <img src={`${API_URL}${logoUrl}`} alt="" className="size-full object-contain" />
      </span>
    );
  const initial = name.trim()[0]?.toUpperCase();
  if (brandColour)
    return (
      <span
        aria-hidden
        className={box}
        style={{ backgroundColor: brandColour, color: textOnColour(brandColour) }}
      >
        {initial}
      </span>
    );
  return (
    <span
      aria-hidden
      className={cn(
        box,
        surface === 'dark' ? 'bg-white/10 text-champagne' : 'bg-evergreen text-champagne',
      )}
    >
      {initial}
    </span>
  );
}
