/**
 * Shared court reference data for Lagos, FCT and Rivers. Upserted by prisma/seed.ts.
 *
 * Sources (checked 26 Dec 2026):
 * - Lagos High Court: 7 judicial divisions per the Chief Judge's notice under s.5(1) High Court Law
 *   2015, reported 12 Jan 2024 (dnllegalandstyle.com): Ikeja, Lagos, Ikorodu, Epe, Badagry,
 *   Eti-Osa, Yaba/Surulere.
 * - FCT High Court: fcthighcourt.gov.ng "Judicial Division" menu and its Magistrate Courts listing.
 * - Rivers High Court: 11 divisions per judiciary.rv.gov.ng home page (divisions page returned 404).
 * - Federal High Court and Court of Appeal: one division in each of Lagos, Abuja and Port Harcourt.
 *
 * UNVERIFIED (ask a tester lawyer to confirm): Lagos magisterial districts (from a directory, not the
 * judiciary site) and Rivers magistrate courts (assumed to sit at the High Court division towns),
 * and the spelling "Sakpenwa".
 */
import type { CourtType } from '../generated/prisma/enums.js';

export interface CourtSeed {
  state: 'Lagos' | 'FCT' | 'Rivers';
  courtType: CourtType;
  division: string;
  name: string;
}

const hc = (
  state: CourtSeed['state'],
  title: string,
  divisions: string[],
  suffix = 'Judicial Division',
) =>
  divisions.map<CourtSeed>((division) => ({
    state,
    courtType: 'HIGH_COURT',
    division,
    name: `${title}, ${division}${suffix ? ` ${suffix}` : ''}`,
  }));

const mc = (state: CourtSeed['state'], title: string, places: string[]) =>
  places.map<CourtSeed>((division) => ({
    state,
    courtType: 'MAGISTRATE_COURT',
    division,
    name: `${title}, ${division}`,
  }));

export const COURTS: CourtSeed[] = [
  // ── Lagos ──
  ...hc('Lagos', 'High Court of Lagos State', [
    'Ikeja',
    'Lagos',
    'Ikorodu',
    'Epe',
    'Badagry',
    'Eti-Osa',
    'Yaba/Surulere',
  ]),
  ...mc('Lagos', "Magistrates' Court, Lagos State", [
    'Ikeja',
    'Lagos',
    'Yaba',
    'Apapa',
    'Ikorodu',
    'Badagry',
    'Epe',
  ]),

  // ── FCT ──
  ...hc(
    'FCT',
    'High Court of the Federal Capital Territory',
    [
      'Maitama',
      'Apo',
      'Asokoro',
      'Gudu',
      'Gwarinpa',
      'Jabi',
      'Life Camp',
      'Lugbe',
      'Wuse Zone 2',
      'Garki',
      'Bwari',
      'Kubwa',
      'Gwagwalada',
      'Kuje',
      'Kwali',
      'Zuba',
      'Nyanya',
      'Jikwoyi',
    ],
    '',
  ),
  ...mc('FCT', "Magistrates' Court, FCT", [
    'Wuse Zone 2',
    'Wuse Zone 6',
    'Karu/Nyanya',
    'Kubwa/Dutse',
    'Bwari',
    'Life Camp/Kado',
    'Gwagwalada',
    'Kwali',
    'Kuje',
    'Jiwa',
    'Zuba',
    'Lugbe',
    'Mpape',
  ]),

  // ── Rivers ──
  ...hc('Rivers', 'High Court of Rivers State', [
    'Port Harcourt',
    'Ahoada',
    'Bori',
    'Degema',
    'Isiokpo',
    'Nchia',
    'Okehi',
    'Okrika',
    'Omoku',
    'Oyigbo',
    'Sakpenwa',
  ]),
  ...mc('Rivers', "Magistrates' Court, Rivers State", [
    'Port Harcourt',
    'Ahoada',
    'Bori',
    'Degema',
    'Isiokpo',
    'Nchia',
    'Okehi',
    'Okrika',
    'Omoku',
    'Oyigbo',
  ]),

  // ── Federal courts ──
  {
    state: 'Lagos',
    courtType: 'FEDERAL_HIGH_COURT',
    division: 'Lagos',
    name: 'Federal High Court, Lagos Judicial Division',
  },
  {
    state: 'FCT',
    courtType: 'FEDERAL_HIGH_COURT',
    division: 'Abuja',
    name: 'Federal High Court, Abuja Judicial Division',
  },
  {
    state: 'Rivers',
    courtType: 'FEDERAL_HIGH_COURT',
    division: 'Port Harcourt',
    name: 'Federal High Court, Port Harcourt Judicial Division',
  },
  {
    state: 'Lagos',
    courtType: 'COURT_OF_APPEAL',
    division: 'Lagos',
    name: 'Court of Appeal, Lagos Division',
  },
  {
    state: 'FCT',
    courtType: 'COURT_OF_APPEAL',
    division: 'Abuja',
    name: 'Court of Appeal, Abuja Division',
  },
  {
    state: 'Rivers',
    courtType: 'COURT_OF_APPEAL',
    division: 'Port Harcourt',
    name: 'Court of Appeal, Port Harcourt Division',
  },
];
