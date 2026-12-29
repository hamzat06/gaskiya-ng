'use client';
import { Download, Share, SquarePlus, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogBody, DialogContent, DialogHeader } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';
import { install, isInstalled, isIos, useInstallPrompt } from '@/lib/pwa';

const DISMISSED = 'gaskiya:install-dismissed';

// "Not now" on the dashboard card, shared by every copy of the card on the page (the dashboard
// places it differently on phones and on wider screens) and kept in this browser.
const dismissListeners = new Set<() => void>();
const useDismissed = () =>
  useSyncExternalStore(
    (l) => {
      dismissListeners.add(l);
      return () => dismissListeners.delete(l);
    },
    () => localStorage.getItem(DISMISSED) === '1',
    () => true,
  );
function dismiss() {
  localStorage.setItem(DISMISSED, '1');
  dismissListeners.forEach((l) => l());
}

/**
 * How this device installs Gaskiya, or null: "prompt" (Chrome, Edge, Android: the browser's own
 * install offer), "ios" (iPhone and iPad: Share → Add to Home Screen). Null once installed and
 * where the browser can't install, and before the page has loaded in the browser.
 */
export function useInstallable(): 'prompt' | 'ios' | null {
  const prompt = useInstallPrompt();
  const [device, setDevice] = useState<{ installed: boolean; ios: boolean } | null>(null);
  useEffect(() => setDevice({ installed: isInstalled(), ios: isIos() }), []);
  if (!device || device.installed) return null;
  if (prompt) return 'prompt';
  return device.ios ? 'ios' : null;
}

/** The browser's install offer ("Install app" in the account menu uses it too). */
export async function installNow() {
  if (await install()) toast.success('Gaskiya is installed');
}

/** The three iPhone steps. */
function IosSteps({ onDark = false }: { onDark?: boolean }) {
  const num = cn('font-semibold', onDark ? 'text-champagne' : 'text-emerald-strong');
  return (
    <ol className={cn('space-y-1.5 text-sm', onDark ? 'text-white/85' : 'text-foreground')}>
      <li className="flex items-center gap-2">
        <span aria-hidden className={num}>
          1
        </span>{' '}
        Tap
        <Share className="size-4" aria-label="Share" /> Share in Safari’s toolbar.
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden className={num}>
          2
        </span>{' '}
        Choose
        <SquarePlus className="size-4" aria-hidden /> Add to Home Screen.
      </li>
      <li className="flex items-start gap-2">
        <span aria-hidden className={num}>
          3
        </span>
        <span>
          Open Gaskiya from your home screen and turn on notifications in Settings → Notifications.
          iPhone only shows reminders for apps on the home screen.
        </span>
      </li>
    </ol>
  );
}

/** The iPhone steps in a dialog: "Install app" in the account menu on an iPhone. */
export function IosInstallDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader title="Install Gaskiya on this iPhone" />
        <DialogBody>
          <IosSteps />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Install Gaskiya" (decided 28 Dec 2026). Hidden once installed and where the browser can't
 * install. `slim` is the dashboard's card (29 Dec 2026): small, white, in the side column, with
 * "Not now"; the full card is for Settings → Notifications, where push needs the app first.
 */
export function InstallCard({ slim = false, className }: { slim?: boolean; className?: string }) {
  const how = useInstallable();
  const dismissed = useDismissed();
  const [steps, setSteps] = useState(false);
  if (!how || (slim && dismissed)) return null;

  if (slim) {
    return (
      <Card data-part="install-card" className={cn('p-4', className)}>
        <div className="flex items-start gap-3">
          <img
            src="/app/icon-192.png"
            alt=""
            className="size-10 shrink-0 rounded-lg ring-1 ring-border"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Install Gaskiya</p>
            <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
              Opens like an app, with hearing reminders on your lock screen.
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            className="-mt-1 -mr-1 shrink-0 text-muted-foreground"
            aria-label="Not now"
            onClick={dismiss}
          >
            <X aria-hidden />
          </Button>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="mt-3 w-full"
          onClick={() => (how === 'prompt' ? void installNow() : setSteps(true))}
        >
          <Download aria-hidden /> {how === 'prompt' ? 'Install' : 'How to install'}
        </Button>
        {how === 'ios' ? <IosInstallDialog open={steps} onOpenChange={setSteps} /> : null}
      </Card>
    );
  }

  return (
    <Card
      className={cn(
        'flex flex-col gap-4 bg-evergreen px-5 py-5 text-white sm:flex-row sm:items-center sm:px-6',
        className,
      )}
    >
      <img
        src="/app/icon-192.png"
        alt=""
        className="size-12 shrink-0 rounded-xl ring-1 ring-white/15"
      />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          Install Gaskiya on this {how === 'ios' ? 'iPhone' : 'device'}
        </p>
        {how === 'ios' ? (
          <div className="mt-2">
            <IosSteps onDark />
          </div>
        ) : (
          <p className="mt-1 text-sm text-white/85">
            Opens like an app, straight to your firm, and can show hearing reminders on your lock
            screen.
          </p>
        )}
      </div>
      {how === 'prompt' ? (
        <Button
          className="bg-white text-evergreen hover:bg-white/90"
          onClick={() => void installNow()}
        >
          <Download aria-hidden /> Install
        </Button>
      ) : null}
    </Card>
  );
}
