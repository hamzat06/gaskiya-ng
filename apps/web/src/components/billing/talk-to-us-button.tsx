'use client';
import dynamic from 'next/dynamic';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { EnquiryPrefill } from './enterprise-band';

const loadDialog = () => import('./enterprise-enquiry-dialog');
const EnquiryDialog = dynamic(() => loadDialog().then((m) => m.EnquiryDialog), { ssr: false });

/** Opens the Enterprise form, whose code is fetched on hover or focus, before the click. */
export function TalkToUsButton({ prefill }: { prefill?: EnquiryPrefill }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // The form is unmounted on close, so put focus back on the button that opened it.
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => button.current?.focus());
  };
  return (
    <>
      <Button
        ref={button}
        onClick={() => setOpen(true)}
        onPointerEnter={() => void loadDialog()}
        onFocus={() => void loadDialog()}
        className="bg-champagne text-evergreen hover:bg-[#d6b273]"
        size="lg"
      >
        Talk to us
      </Button>
      {open ? <EnquiryDialog prefill={prefill} onClose={close} /> : null}
    </>
  );
}
