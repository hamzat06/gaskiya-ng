'use client';
import {
  CASE_STATUS_LABEL,
  CLIENT_TYPE_LABEL,
  CLOSENESS_LABEL,
  type ConflictMatch,
  formatDateTime,
  PARTY_ROLE_LABEL,
} from '@gaskiya/shared';
import { Printer } from 'lucide-react';
import { useFirm } from '@/components/firm/firm-context';
import { Button } from '@/components/ui/button';
import { useConflicts } from './conflict-results';

function describe(m: ConflictMatch): string {
  if (m.kind === 'CLIENT')
    return `Client (${CLIENT_TYPE_LABEL[m.type]})${m.trashed ? ', in Trash' : ''}`;
  const role = PARTY_ROLE_LABEL[m.role];
  if (!m.case) return `${role} on a case the checker is not assigned to`;
  const suit = m.case.suitNumber ? `, ${m.case.suitNumber}` : '';
  const state = m.case.trashed ? 'in Trash' : CASE_STATUS_LABEL[m.case.status].toLowerCase();
  return `${role} in ${m.case.title}${suit} (${state})`;
}

/**
 * "Print record": a one-page note for the client file saying who checked which name, when, and
 * what was found. Hidden on screen; only it is printed (see .print-record in globals.css).
 */
export function ConflictRecord({ name }: { name: string }) {
  const { firm, me } = useFirm();
  const q = useConflicts(name);
  if (!q.data) return null;
  const { matches, hasMore } = q.data;
  const when = formatDateTime(new Date(q.dataUpdatedAt));
  return (
    <>
      <div className="mt-4 flex justify-end">
        <Button variant="outline" size="sm" onClick={() => window.print()}>
          <Printer aria-hidden /> Print record
        </Button>
      </div>
      <section className="print-record hidden p-8 font-sans text-[11pt] leading-relaxed">
        <p className="text-[9pt] tracking-wide uppercase">{firm.name}</p>
        <h1 className="mt-1 text-[16pt] font-semibold">Conflict check record</h1>
        <table className="mt-4 w-full border-collapse text-left">
          <tbody>
            <tr>
              <th className="w-40 py-1 pr-4 align-top font-semibold">Name checked</th>
              <td className="py-1">{name.trim()}</td>
            </tr>
            <tr>
              <th className="py-1 pr-4 align-top font-semibold">Checked by</th>
              <td className="py-1">{me.user.fullName}</td>
            </tr>
            <tr>
              <th className="py-1 pr-4 align-top font-semibold">Date and time</th>
              <td className="py-1">{when} (Lagos time)</td>
            </tr>
            <tr>
              <th className="py-1 pr-4 align-top font-semibold">Result</th>
              <td className="py-1 font-semibold">
                {matches.length
                  ? `${matches.length}${hasMore ? '+' : ''} possible conflict${matches.length === 1 ? '' : 's'} found`
                  : 'No matches found'}
              </td>
            </tr>
          </tbody>
        </table>
        {matches.length ? (
          <table className="mt-5 w-full border-collapse text-left text-[10pt]">
            <thead>
              <tr className="border-b border-black">
                <th className="py-1 pr-3">Name</th>
                <th className="py-1 pr-3">Closeness</th>
                <th className="py-1">Found as</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((m) => (
                <tr key={`${m.kind}-${m.id}`} className="border-b border-gray-300 align-top">
                  <td className="py-1 pr-3">{m.name}</td>
                  <td className="py-1 pr-3 whitespace-nowrap">{CLOSENESS_LABEL[m.closeness]}</td>
                  <td className="py-1">{describe(m)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <p className="mt-5 text-[9pt]">
          Searched every client and case party of {firm.name} on Gaskiya, including closed cases and
          Trash, for names spelled like the one checked.
          {hasMore ? ' Only the closest matches are listed.' : ''}
        </p>
        <p className="mt-10 text-[10pt]">Signed: ______________________________</p>
      </section>
    </>
  );
}
