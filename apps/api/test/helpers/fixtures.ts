import { randomUUID } from 'node:crypto';
import { assertDevOrTest } from '../../src/config/dev-only.js';
import { unscoped } from './db.js';

let counter = 0;

/**
 * One fully populated firm: a row in every firm-owned table, created with the unscoped client so
 * the fixture itself does not depend on the code under test.
 */
export async function createFirmFixture(label: string, court: { id: string }) {
  assertDevOrTest('test fixtures');
  const n = `${label.toLowerCase()}${++counter}${Date.now() % 100000}`;
  const user = await unscoped.user.create({
    data: {
      email: `${n}@example.ng`,
      fullName: `${label} Admin`,
      passwordHash: 'x',
      emailVerifiedAt: new Date(),
    },
  });
  const firm = await unscoped.firm.create({
    data: {
      name: `${label} Chambers`,
      slug: n,
      email: `${n}@firm.ng`,
      signupType: 'FIRM',
      trialEndsAt: new Date(Date.now() + 14 * 864e5),
    },
  });
  const membership = await unscoped.membership.create({
    data: { userId: user.id, firmId: firm.id, role: 'ADMIN' },
  });
  const client = await unscoped.client.create({
    data: {
      firmId: firm.id,
      type: 'INDIVIDUAL',
      name: `${label} Client`,
      nameNorm: `${label}CLIENT`,
    },
  });
  const kase = await unscoped.case.create({
    data: {
      firmId: firm.id,
      clientId: client.id,
      title: `${label} v State`,
      suitNumber: `LD/${counter}/2025`,
      suitNumberNorm: `LD${counter}2025`,
      caseType: 'CIVIL',
      courtId: court.id,
    },
  });
  const party = await unscoped.caseParty.create({
    data: {
      firmId: firm.id,
      caseId: kase.id,
      name: `${label} Party`,
      nameNorm: `${label}PARTY`,
      role: 'CLAIMANT',
    },
  });
  await unscoped.caseAssignment.create({
    data: { firmId: firm.id, caseId: kase.id, membershipId: membership.id },
  });
  const hearing = await unscoped.hearing.create({
    data: {
      firmId: firm.id,
      caseId: kase.id,
      date: new Date('2027-01-14'),
      startsAt: new Date('2027-01-14T08:00:00Z'),
      purpose: 'MENTION',
      createdByName: user.fullName,
    },
  });
  const note = await unscoped.caseNote.create({
    data: {
      firmId: firm.id,
      caseId: kase.id,
      authorId: user.id,
      authorName: user.fullName,
      body: 'note',
    },
  });
  const document = await unscoped.document.create({
    data: {
      firmId: firm.id,
      caseId: kase.id,
      docType: 'MOTION',
      storageKey: `${firm.id}/${n}.pdf`,
      fileName: 'motion.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1024n,
      uploadedByName: user.fullName,
    },
  });
  await unscoped.documentText.create({
    data: {
      firmId: firm.id,
      documentId: document.id,
      content: `${label} secret words`,
      status: 'EXTRACTED',
    },
  });
  const invite = await unscoped.invite.create({
    data: {
      firmId: firm.id,
      email: `invitee-${n}@example.ng`,
      role: 'LAWYER',
      tokenHash: `hash-${n}`,
      invitedById: user.id,
      expiresAt: new Date(Date.now() + 7 * 864e5),
    },
  });
  const invoice = await unscoped.invoice.create({
    data: {
      firmId: firm.id,
      clientId: client.id,
      caseId: kase.id,
      number: `INV-${n}`,
      status: 'SENT',
      issueDate: new Date(),
      dueDate: new Date(),
      createdByName: user.fullName,
    },
  });
  await unscoped.invoiceItem.create({
    data: {
      firmId: firm.id,
      invoiceId: invoice.id,
      description: 'Fees',
      unitPriceKobo: 100n,
      amountKobo: 100n,
    },
  });
  await unscoped.payment.create({
    data: {
      firmId: firm.id,
      invoiceId: invoice.id,
      amountKobo: 100n,
      method: 'CASH',
      paidOn: new Date(),
      recordedByName: user.fullName,
    },
  });
  await unscoped.subscription.create({
    data: { firmId: firm.id, plan: 'FIRM', interval: 'MONTHLY', status: 'ACTIVE' },
  });
  await unscoped.billingCheckout.create({
    data: {
      firmId: firm.id,
      reference: `gsk_co_fixture_${firm.id}`,
      plan: 'FIRM',
      interval: 'MONTHLY',
      amountKobo: 45_000_00,
      email: user.email!,
      createdById: user.id,
      createdByName: user.fullName,
    },
  });
  await unscoped.subscriptionPayment.create({
    data: {
      firmId: firm.id,
      key: `gsk_co_fixture_${firm.id}`,
      kind: 'NEW_PLAN',
      plan: 'FIRM',
      interval: 'MONTHLY',
      amountKobo: 45_000_00n,
      paidAt: new Date(),
    },
  });
  await unscoped.notificationPreference.create({
    data: { firmId: firm.id, membershipId: membership.id },
  });
  await unscoped.notificationLog.create({
    data: {
      firmId: firm.id,
      channel: 'EMAIL',
      recipient: user.email!,
      template: 'test',
      status: 'LOGGED',
      driver: 'log',
    },
  });
  await unscoped.pushSubscription.create({
    data: {
      firmId: firm.id,
      userId: user.id,
      familyId: randomUUID(),
      deviceLabel: 'Chrome on Android',
      endpoint: `https://fcm.googleapis.com/fcm/send/fixture-${firm.id}`,
      p256dh: 'BFixture',
      auth: 'fixture',
    },
  });
  const caseLink = await unscoped.caseLink.create({
    data: {
      firmId: firm.id,
      caseId: kase.id,
      tokenHash: `link-${n}`,
      clientTitle: `${label} matter`,
      expiresAt: new Date(Date.now() + 90 * 864e5),
      createdByName: user.fullName,
    },
  });
  await unscoped.caseLinkCode.create({
    data: {
      firmId: firm.id,
      linkId: caseLink.id,
      codeHash: `code-${n}`,
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  await unscoped.caseLinkVisit.create({
    data: {
      firmId: firm.id,
      linkId: caseLink.id,
      tokenHash: `visit-${n}`,
      expiresAt: new Date(Date.now() + 1_800_000),
    },
  });
  await unscoped.auditLog.create({
    data: {
      firmId: firm.id,
      userId: user.id,
      userName: user.fullName,
      action: 'create',
      entity: 'Case',
      entityId: kase.id,
    },
  });
  await unscoped.dataImport.create({
    data: {
      firmId: firm.id,
      fileName: `${n}.xlsx`,
      createdByName: user.fullName,
      membershipId: membership.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  await unscoped.dataExport.create({
    data: {
      firmId: firm.id,
      kind: 'CASES',
      fileName: `${n}.xlsx`,
      requestedByName: user.fullName,
      membershipId: membership.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  // A write that hasn't finished (the storage check's upload intent).
  await unscoped.pendingUpload.create({
    data: { firmId: firm.id, storageKey: `${firm.id}/pending/${n}`, kind: 'DOCUMENT' },
  });
  // A storage pack (SPEC "Storage packs").
  await unscoped.storagePack.create({
    data: {
      firmId: firm.id,
      size: 'PACK_25GB',
      interval: 'MONTHLY',
      status: 'ACTIVE',
      reference: `gsk_pk_fixture_${firm.id}`,
      paidUntil: new Date(Date.now() + 20 * 86_400_000),
    },
  });

  return {
    user,
    firm,
    membership,
    client,
    case: kase,
    party,
    hearing,
    note,
    document,
    invite,
    invoice,
  };
}

export type FirmFixture = Awaited<ReturnType<typeof createFirmFixture>>;

export async function createCourt() {
  return unscoped.court.create({
    data: {
      state: 'Lagos',
      courtType: 'HIGH_COURT',
      division: `Ikeja ${Date.now()}`,
      name: 'High Court of Lagos State, Ikeja',
    },
  });
}
