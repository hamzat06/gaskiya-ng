import { CLOSENESS_LABEL, type Closeness } from '@gaskiya/shared';
import { Briefcase, Lightbulb, User } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader } from '@/components/ui/card';
import { CLOSENESS_TONE } from './conflict-results';

const MEANING: Record<Closeness, string> = {
  EXACT: 'The same name, ignoring capitals, spaces and punctuation.',
  VERY_CLOSE: 'Nearly the same, such as “Adeyemi Holding” for “Adeyemi Holdings Ltd”.',
  POSSIBLE: 'Shares part of the name. Worth a look, often someone else.',
};

/** Shown on the conflict check page before a name is checked. */
export function ConflictGuide() {
  return (
    <Card>
      <CardHeader
        title="How the check works"
        description="It looks through your whole firm, not only the cases you're assigned to."
      />
      <div className="grid gap-6 border-t border-border px-5 py-5 sm:px-6 md:grid-cols-2">
        <section aria-labelledby="conflict-scope">
          <h3 id="conflict-scope" className="text-sm font-semibold">
            What it searches
          </h3>
          <ul className="mt-3 space-y-3 text-sm">
            <li className="flex gap-3">
              <User className="mt-0.5 size-4 shrink-0 text-emerald" aria-hidden />
              <span>
                <span className="font-medium">Clients</span>
                <span className="block text-muted-foreground">Including clients in the trash.</span>
              </span>
            </li>
            <li className="flex gap-3">
              <Briefcase className="mt-0.5 size-4 shrink-0 text-emerald" aria-hidden />
              <span>
                <span className="font-medium">Parties in cases</span>
                <span className="block text-muted-foreground">
                  Claimants, defendants and others, in open, closed and trashed cases. You can open
                  only the cases you&apos;re assigned to.
                </span>
              </span>
            </li>
          </ul>
        </section>
        <section aria-labelledby="conflict-closeness">
          <h3 id="conflict-closeness" className="text-sm font-semibold">
            How close a match is
          </h3>
          <dl className="mt-3 space-y-3 text-sm">
            {(Object.keys(CLOSENESS_LABEL) as Closeness[]).map((c) => (
              <div key={c}>
                <dt>
                  <Badge tone={CLOSENESS_TONE[c]}>{CLOSENESS_LABEL[c]}</Badge>
                </dt>
                <dd className="mt-1 text-muted-foreground">{MEANING[c]}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <div className="flex gap-3 rounded-b-xl border-t border-border bg-muted/40 px-5 py-4 text-sm sm:px-6">
        <Lightbulb className="mt-0.5 size-4 shrink-0 text-emerald" aria-hidden />
        <p className="text-muted-foreground">
          Check every person and company involved one at a time: the client, the other side, and a
          company&apos;s directors. Try other spellings and former names too.
        </p>
      </div>
    </Card>
  );
}
