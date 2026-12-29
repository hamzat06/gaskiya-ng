import { describe, expect, it } from 'vitest';
import { type CourtFact, matchCourt } from '../../src/imports/check.js';
import { parseDate, parseTime, parseYesNo } from '../../src/imports/parse-values.js';
import { looksLike, similarity } from '../../src/imports/similarity.js';

const val = <T>(r: { ok: boolean; value?: T; error?: string }) =>
  r.ok ? r.value : `ERR ${r.error}`;

describe('import dates: day/month/year, as Nigerians write them', () => {
  it.each([
    ['14/01/2027', '2027-01-14'],
    ['14-1-27', '2027-01-14'],
    ['4.2.2027', '2027-02-04'],
    ['14 Jan 2027', '2027-01-14'],
    ['Tue 14 January 2027', '2027-01-14'],
    ['14th Jan, 2027', '2027-01-14'],
    ['2027-01-14', '2027-01-14'],
    ['46401', '2027-01-14'],
  ])('%s → %s', (typed, key) => expect(val(parseDate(typed))).toBe(key));

  it('Excel dates (stored as dates) keep their day', () => {
    expect(val(parseDate(new Date(Date.UTC(2027, 0, 14))))).toBe('2027-01-14');
  });

  it('month/day/year and nonsense are refused in plain words', () => {
    expect(val(parseDate('01/14/2027'))).toMatch(/day\/month\/year.*month 14/);
    expect(val(parseDate('31/02/2027'))).toMatch(/isn’t a real date/);
    expect(val(parseDate('next week'))).toMatch(/day\/month\/year/);
  });
});

describe('import times', () => {
  it.each([
    ['09:30', '09:30'],
    ['9.30', '09:30'],
    ['9:30am', '09:30'],
    ['2pm', '14:00'],
    ['12pm', '12:00'],
    ['12am', '00:00'],
    ['14:00', '14:00'],
    ['0.375', '09:00'],
  ])('%s → %s', (typed, t) => expect(val(parseTime(typed))).toBe(t));

  it('Excel times (dates on 30 Dec 1899) and bad times', () => {
    expect(val(parseTime(new Date(Date.UTC(1899, 11, 30, 9, 30))))).toBe('09:30');
    expect(val(parseTime('9'))).toMatch(/^ERR/);
    expect(val(parseTime('25:00'))).toMatch(/^ERR/);
    expect(val(parseTime('13pm'))).toMatch(/^ERR/);
  });

  it('yes and no', () => {
    expect(val(parseYesNo('Yes'))).toBe(true);
    expect(val(parseYesNo('n'))).toBe(false);
    expect(val(parseYesNo('maybe'))).toMatch(/Yes or No/);
  });
});

describe('court matching', () => {
  const courts: CourtFact[] = [
    {
      id: 'ikeja',
      courtType: 'HIGH_COURT',
      state: 'Lagos',
      division: 'Ikeja',
      name: 'High Court of Lagos State, Ikeja',
    },
    {
      id: 'lagos',
      courtType: 'HIGH_COURT',
      state: 'Lagos',
      division: 'Lagos',
      name: 'High Court of Lagos State, Lagos',
    },
    {
      id: 'mag-ikeja',
      courtType: 'MAGISTRATE_COURT',
      state: 'Lagos',
      division: 'Ikeja',
      name: "Magistrates' Court, Lagos State, Ikeja",
    },
    {
      id: 'fhc-abuja',
      courtType: 'FEDERAL_HIGH_COURT',
      state: 'FCT',
      division: 'Abuja',
      name: 'Federal High Court, Abuja',
    },
  ];
  const row = (courtType: string, state: string, division: string) => ({
    row: 2,
    cells: Object.fromEntries(Object.entries({ courtType, state, division }).filter(([, v]) => v)),
  });

  it('exact, any case or spelling of the type and state', () => {
    expect(matchCourt(row('High Court', 'Lagos', 'ikeja'), courts)).toMatchObject({
      kind: 'found',
      court: { id: 'ikeja' },
    });
    expect(matchCourt(row('FHC', 'Abuja', ''), courts)).toMatchObject({
      kind: 'found',
      court: { id: 'fhc-abuja' },
    });
    expect(matchCourt(row('high court', 'Lagos State', 'Lagos'), courts)).toMatchObject({
      kind: 'found',
      court: { id: 'lagos' },
    });
    expect(matchCourt(row('', '', ''), courts)).toEqual({ kind: 'none' });
  });

  it('a close division is a suggestion, several are a pick, none is a choice', () => {
    const one = matchCourt(row('High Court', 'Lagos', 'Ikejja'), courts);
    expect(one).toMatchObject({
      kind: 'choice',
      question: expect.stringMatching(/did you mean High Court of Lagos State, Ikeja/),
    });
    const two = matchCourt(row('', 'Lagos', 'Ikeja'), courts);
    expect(two.kind === 'choice' && two.suggestions.map((c) => c.id).sort()).toEqual([
      'ikeja',
      'mag-ikeja',
    ]);
    const none = matchCourt(row('High Court', 'Lagos', 'Badagry'), courts);
    expect(none).toMatchObject({ kind: 'choice', suggestions: [] });
    const kano = matchCourt(row('High Court', 'Kano', 'Kano'), courts);
    expect(kano).toMatchObject({
      kind: 'choice',
      question: expect.stringMatching(/doesn’t have High Court in “Kano” yet/),
    });
    expect(matchCourt(row('Supreme Court', 'Lagos', 'Ikeja'), courts)).toMatchObject({
      kind: 'problem',
    });
  });

  it('similarity behaves like pg_trgm, and typos look alike', () => {
    expect(similarity('Ikeja', 'Ikeja')).toBe(1);
    expect(similarity('abc', 'xyz')).toBe(0);
    expect(looksLike('Ikejja', 'Ikeja')).toBe(true);
    expect(looksLike('Ikorodu', 'Ikeja')).toBe(false);
  });
});
