import type { ClientType } from '@gaskiya/shared';
import { Building2 } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

/** Initials for a person, a building for a company. */
export function ClientAvatar({
  name,
  type,
  size = 'md',
}: {
  name: string;
  type: ClientType;
  size?: 'md' | 'lg';
}) {
  if (type === 'CORPORATE')
    return (
      <span
        aria-hidden
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-full bg-info-bg text-info-fg',
          size === 'lg' ? 'size-11' : 'size-9',
        )}
      >
        <Building2 className={size === 'lg' ? 'size-5' : 'size-4'} />
      </span>
    );
  return <Avatar name={name} size={size} />;
}
