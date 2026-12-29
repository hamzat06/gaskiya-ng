import { formatDateKey, OPS_FUNNEL_LABEL, type OpsFunnel } from '@gaskiya/shared';
import { Card, CardHeader } from '@/components/ui/card';

/**
 * Activation (decided 29 Dec 2026): firms that signed up in the period and reached each step, in
 * any order. Each step's share is of all sign-ups in the period, so it never passes 100%.
 */
export function Funnel({ funnel }: { funnel: OpsFunnel }) {
  const total = funnel.steps[0]?.count ?? 0;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  return (
    <section aria-labelledby="funnel-heading">
      <Card className="h-full overflow-hidden">
        <CardHeader
          id="funnel-heading"
          title={`Activation, last ${funnel.days} days of sign-ups`}
          description={`Firms that signed up since ${formatDateKey(funnel.from)} and reached each step, in any order, as a % of all sign-ups (Signed up = 100%). Counts only.`}
        />
        {total ? (
          <table className="w-full text-sm">
            <caption className="sr-only">
              Firms that reached each step, and their share of all sign-ups
            </caption>
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th scope="col" className="px-5 pt-3 pb-1 font-semibold sm:px-6">
                  Step
                </th>
                <th scope="col" className="hidden w-[45%] pt-3 pb-1 sm:table-cell">
                  <span className="sr-only">Bar</span>
                </th>
                <th scope="col" className="pt-3 pb-1 text-right font-semibold">
                  Firms
                </th>
                <th scope="col" className="px-5 pt-3 pb-1 text-right font-semibold sm:px-6">
                  % of sign-ups
                </th>
              </tr>
            </thead>
            <tbody>
              {funnel.steps.map((s) => (
                <tr key={s.step}>
                  <th scope="row" className="px-5 py-2 text-left font-normal sm:px-6">
                    {OPS_FUNNEL_LABEL[s.step]}
                    <span className="mt-1 block h-2.5 rounded-r bg-muted sm:hidden" aria-hidden>
                      <span
                        className="block h-full rounded-r bg-emerald-strong"
                        style={{ width: `${pct(s.count)}%` }}
                      />
                    </span>
                  </th>
                  <td className="hidden py-2 sm:table-cell" aria-hidden>
                    <span className="block h-4 rounded-r bg-muted">
                      <span
                        className="block h-full rounded-r bg-emerald-strong"
                        style={{ width: `${pct(s.count)}%` }}
                      />
                    </span>
                  </td>
                  <td className="py-2 pl-3 text-right font-semibold tabular-nums">{s.count}</td>
                  <td className="px-5 py-2 text-right text-muted-foreground tabular-nums sm:px-6">
                    {pct(s.count)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="px-5 py-4 text-sm text-muted-foreground sm:px-6">
            No firm has signed up in the last {funnel.days} days.
          </p>
        )}
      </Card>
    </section>
  );
}
