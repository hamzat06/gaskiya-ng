'use client';
import { ArrowRight, ScanSearch } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { ConflictResults } from './conflict-results';

/**
 * One-click conflict check next to a name being typed (SPEC: creating a client or adding a party
 * offers one). Opens the results in a dialog so the form keeps what was typed.
 */
export function ConflictCheckButton({
  name,
  compact = false,
}: {
  name: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const value = name.trim();
  const ready = value.length >= 2;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!ready}
        onClick={() => setOpen(true)}
        aria-label={
          ready ? `Check “${value}” for conflicts` : 'Check for conflicts (type a name first)'
        }
        title={ready ? undefined : 'Type a name first'}
      >
        <ScanSearch aria-hidden /> {compact ? 'Check' : 'Check for conflicts'}
      </Button>
      <DialogContent wide>
        <DialogHeader
          title="Conflict check"
          description="Clients and case parties in your firm with a name like this."
        />
        <DialogBody>{open ? <ConflictResults name={value} compact /> : null}</DialogBody>
        <DialogFooter>
          <Button asChild variant="ghost">
            <Link href={`/conflicts?name=${encodeURIComponent(value)}`}>
              Open on the Conflict check page <ArrowRight aria-hidden />
            </Link>
          </Button>
          <Button type="button" onClick={() => setOpen(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
