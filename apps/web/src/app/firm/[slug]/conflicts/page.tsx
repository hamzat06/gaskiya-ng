'use client';
import { ScanSearch } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { ConflictGuide } from '@/components/conflicts/conflict-guide';
import { ConflictRecord } from '@/components/conflicts/conflict-record';
import { ConflictResults } from '@/components/conflicts/conflict-results';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';

/**
 * Conflict check (SPEC "Search and conflict check"): type a person or company and see everyone in
 * the firm's clients and case parties with a name like it. The name lives in the address, so a
 * check can be shared or revisited.
 */
export default function ConflictsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname().replace(/^\/firm\/[^/]+/, '') || '/';
  const checked = params.get('name') ?? '';
  const [name, setName] = useState(checked);
  const [error, setError] = useState('');
  const id = useId();
  useEffect(() => setName(checked), [checked]);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Conflict check"
        description="Before taking on a matter, check whether anyone involved is already a client or a party in one of your cases."
      />
      <form
        role="search"
        noValidate
        className="mb-6 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = name.trim();
          if (v.length < 2) return setError('Type at least 2 letters.');
          setError('');
          router.replace(`${pathname}?name=${encodeURIComponent(v)}`, { scroll: false });
        }}
      >
        <label htmlFor={id} className="text-sm font-medium">
          Person or company name
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id={id}
            type="search"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              // Clearing the box (✕, Esc or deleting the text) clears the results too.
              if (!e.target.value) {
                setError('');
                if (checked) router.replace(pathname, { scroll: false });
              }
            }}
            placeholder="For example, Adeyemi Holdings Ltd"
            autoComplete="off"
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
            className="sm:flex-1"
          />
          <Button type="submit">
            <ScanSearch aria-hidden /> Check
          </Button>
        </div>
        {error ? (
          <p id={`${id}-error`} className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </form>
      {checked ? (
        <>
          <ConflictResults name={checked} />
          <ConflictRecord name={checked} />
        </>
      ) : (
        <ConflictGuide />
      )}
    </div>
  );
}
