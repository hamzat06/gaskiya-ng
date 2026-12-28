'use client';
import { Download, Share, SquarePlus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { toast } from '@/components/ui/toaster';
import { install, isInstalled, isIos, useInstallPrompt } from '@/lib/pwa';

const DISMISSED = 'gaskiya:install-dismissed';

/**
 * "Install Gaskiya" (decided 28 Dec 2026). Chrome, Edge and Android: the browser's own install
 * offer. iPhone and iPad: how to add it to the home screen, which push needs there. Hidden once
 * installed, and where the browser can't install. On the dashboard it can be dismissed.
 */
export function InstallCard({ dismissible = false }: { dismissible?: boolean }) {
  const prompt = useInstallPrompt();
  const [state, setState] = useState<{
    installed: boolean;
    ios: boolean;
    dismissed: boolean;
  } | null>(null);
  useEffect(() => {
    setState({
      installed: isInstalled(),
      ios: isIos(),
      dismissed: dismissible && localStorage.getItem(DISMISSED) === '1',
    });
  }, [dismissible]);
  if (!state || state.installed || state.dismissed) return null;
  if (!prompt && !state.ios) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISSED, '1');
    setState({ ...state, dismissed: true });
  };

  return (
    <Card className="relative flex flex-col gap-4 bg-evergreen px-5 py-5 text-white sm:flex-row sm:items-center sm:px-6">
      <img
        src="/app/icon-192.png"
        alt=""
        className="size-12 shrink-0 rounded-xl ring-1 ring-white/15"
      />
      <div className="min-w-0 flex-1 pr-8 sm:pr-0">
        <p className="font-semibold">Install Gaskiya on this {state.ios ? 'iPhone' : 'device'}</p>
        {state.ios ? (
          <ol className="mt-2 space-y-1.5 text-sm text-white/85">
            <li className="flex items-center gap-2">
              <span aria-hidden className="font-semibold text-champagne">
                1
              </span>{' '}
              Tap
              <Share className="size-4" aria-label="Share" /> Share in Safari’s toolbar.
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden className="font-semibold text-champagne">
                2
              </span>{' '}
              Choose
              <SquarePlus className="size-4" aria-hidden /> Add to Home Screen.
            </li>
            <li className="flex items-start gap-2">
              <span aria-hidden className="font-semibold text-champagne">
                3
              </span>
              <span>
                Open Gaskiya from your home screen and turn on notifications in Settings →
                Notifications. iPhone only shows reminders for apps on the home screen.
              </span>
            </li>
          </ol>
        ) : (
          <p className="mt-1 text-sm text-white/85">
            Opens like an app, straight to your firm, and can show hearing reminders on your lock
            screen.
          </p>
        )}
      </div>
      {prompt ? (
        <Button
          className="bg-white text-evergreen hover:bg-white/90"
          onClick={async () => {
            if (await install()) toast.success('Gaskiya is installed');
          }}
        >
          <Download aria-hidden /> Install
        </Button>
      ) : null}
      {dismissible ? (
        <button
          type="button"
          onClick={dismiss}
          aria-label="Not now"
          className="absolute top-3 right-3 inline-flex size-9 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </Card>
  );
}
