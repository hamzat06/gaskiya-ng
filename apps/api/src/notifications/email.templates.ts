import { ANTI_PHISHING_LINE, CASE_LINK_CODE_MINUTES, CONTACTS } from '@gaskiya/shared';
/**
 * Transactional email content. Plain words, one action each. HTML is kept simple for every
 * mail client; the text version is always sent too.
 */
export interface RenderedEmail {
  template: string;
  subject: string;
  text: string;
  html: string;
  /**
   * Replies go here instead of EMAIL_REPLY_TO: billing@ for Gaskiya's billing emails, the firm's
   * own email for anything a firm sends its clients, the enquirer for an Enterprise enquiry.
   */
  replyTo?: string;
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const footerFor = (address: string) =>
  `Questions? Reply to this email or write to <a href="mailto:${address}" style="color:#047857">${address}</a>.`;
const supportFooter = footerFor(CONTACTS.support);

/**
 * Gaskiya's own billing emails (subscription, trial, storage packs, seats): replies go to
 * billing@, and the footer says so (decided 30 Dec 2026). Account emails keep support@ (EMAIL_REPLY_TO).
 */
export const BILLING_REPLY_TO = `Gaskiya Billing <${CONTACTS.billing}>`;
function billing(email: RenderedEmail): RenderedEmail {
  return {
    ...email,
    replyTo: BILLING_REPLY_TO,
    html: email.html.replace(supportFooter, footerFor(CONTACTS.billing)),
  };
}

function layout(title: string, body: string, footer = supportFooter): string {
  return `<!doctype html><html><body style="margin:0;background:#f7f5ee;font-family:Inter,Arial,sans-serif;color:#1a1f1d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:#012821;color:#ffffff;padding:16px 24px;font-size:18px;font-weight:600">Gaskiya<span style="color:#c8a05a">.</span></td></tr>
<tr><td style="padding:24px"><h1 style="font-size:18px;margin:0 0 12px">${esc(title)}</h1>${body}</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #e7e4da;color:#4b5550;font-size:13px">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

const codeBlock = (code: string) =>
  `<p style="font-size:28px;letter-spacing:6px;font-weight:700;margin:16px 0;color:#012821">${esc(code)}</p>`;

export function verifyEmailTemplate(name: string, code: string): RenderedEmail {
  const first = name.split(' ')[0] ?? name;
  return {
    template: 'auth.verify-email',
    subject: `${code} is your Gaskiya code`,
    text: `Hello ${first},\n\nYour Gaskiya confirmation code is ${code}. It expires in 24 hours.\n\nIf you didn't sign up for Gaskiya, ignore this email.`,
    html: layout(
      'Confirm your email',
      `<p>Hello ${esc(first)},</p><p>Enter this code to confirm your email address. It expires in 24 hours.</p>${codeBlock(code)}<p style="color:#4b5550;font-size:13px">If you didn't sign up for Gaskiya, ignore this email.</p>`,
    ),
  };
}

export function resetPasswordTemplate(name: string, code: string): RenderedEmail {
  const first = name.split(' ')[0] ?? name;
  return {
    template: 'auth.reset-password',
    subject: `${code} is your Gaskiya password reset code`,
    text: `Hello ${first},\n\nYour password reset code is ${code}. It expires in 1 hour. Resetting your password logs you out everywhere.\n\nIf you didn't ask to reset your password, ignore this email. Your password has not changed.`,
    html: layout(
      'Reset your password',
      `<p>Hello ${esc(first)},</p><p>Enter this code to choose a new password. It expires in 1 hour. Resetting your password logs you out on every device.</p>${codeBlock(code)}<p style="color:#4b5550;font-size:13px">If you didn't ask for this, ignore this email. Your password has not changed.</p>`,
    ),
  };
}

/** Sent when someone signs up with an email that already has an account (decision B). */
export function accountExistsTemplate(
  name: string,
  loginUrl: string,
  resetUrl: string,
): RenderedEmail {
  const first = name.split(' ')[0] ?? name;
  return {
    template: 'auth.account-exists',
    subject: 'You already have a Gaskiya account',
    text: `Hello ${first},\n\nSomeone tried to sign up for Gaskiya with this email address, which already has an account.\n\nTo add a new firm, log in: ${loginUrl}\nForgot your password? Reset it: ${resetUrl}\n\nIf this wasn't you, you can ignore this email. Nothing has changed.`,
    html: layout(
      'You already have an account',
      `<p>Hello ${esc(first)},</p><p>Someone tried to sign up for Gaskiya with this email address, which already has an account.</p><p><a href="${esc(loginUrl)}" style="color:#047857;font-weight:600">Log in to add a new firm</a></p><p><a href="${esc(resetUrl)}" style="color:#047857">Forgot your password? Reset it</a></p><p style="color:#4b5550;font-size:13px">If this wasn't you, ignore this email. Nothing has changed.</p>`,
    ),
  };
}

/**
 * Invite link (SPEC "Invites"). Never contains a password. The wording differs for people who
 * already have an account; only the invitee's inbox sees which one was sent.
 */
export function inviteTemplate(p: {
  firmName: string;
  inviterName: string;
  roleLabel: string;
  link: string;
  expiresOn: string;
  existingAccount: boolean;
}): RenderedEmail {
  const action = p.existingAccount
    ? 'Log in with your Gaskiya account to accept.'
    : 'Choose your name and password to accept.';
  return {
    template: 'invites.invite',
    subject: `${p.inviterName} invited you to ${p.firmName} on Gaskiya`,
    text: `Hello,\n\n${p.inviterName} invited you to join ${p.firmName} on Gaskiya as ${p.roleLabel}.\n\n${action}\n${p.link}\n\nThe link works until ${p.expiresOn}. If you weren't expecting this, ignore this email.`,
    html: layout(
      `Join ${p.firmName} on Gaskiya`,
      `<p>${esc(p.inviterName)} invited you to join <strong>${esc(p.firmName)}</strong> as ${esc(p.roleLabel)}.</p><p>${esc(action)}</p><p><a href="${esc(p.link)}" style="display:inline-block;background:#047857;color:#ffffff;padding:12px 20px;border-radius:6px;font-weight:600;text-decoration:none">Accept invite</a></p><p style="color:#4b5550;font-size:13px">The link works until ${esc(p.expiresOn)}. If you weren't expecting this, ignore this email.</p>`,
    ),
  };
}

/** To a firm's Admins when someone leaves and some open cases are left with nobody assigned. */
export function casesUnassignedTemplate(p: {
  firmName: string;
  personName: string;
  cases: { title: string; suitNumber: string | null }[];
  link: string;
}): RenderedEmail {
  const lines = p.cases.map((c) => (c.suitNumber ? `${c.title} (${c.suitNumber})` : c.title));
  return {
    template: 'members.cases-unassigned',
    subject: `${p.cases.length} case${p.cases.length === 1 ? '' : 's'} at ${p.firmName} need someone assigned`,
    text: `Hello,\n\n${p.personName} is no longer in ${p.firmName}. These open cases now have nobody assigned:\n\n${lines.map((l) => `- ${l}`).join('\n')}\n\nAssign someone so reminders reach the right person: ${p.link}`,
    html: layout(
      'Cases need someone assigned',
      `<p>${esc(p.personName)} is no longer in ${esc(p.firmName)}. These open cases now have nobody assigned:</p><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul><p><a href="${esc(p.link)}" style="color:#047857;font-weight:600">Open Gaskiya</a></p>`,
    ),
  };
}

export interface HearingLine {
  /** "9:30 am", or "Time not set". */
  time: string;
  purpose: string;
  caseTitle: string;
  suitNumber: string | null;
  court: string | null;
  link: string;
}

const hearingText = (h: HearingLine) =>
  [`${h.time} · ${h.purpose}: ${h.caseTitle}`, h.suitNumber, h.court].filter(Boolean).join('\n  ');

const hearingHtml = (h: HearingLine) =>
  `<tr><td style="padding:10px 0;border-top:1px solid #e7e4da;vertical-align:top;width:84px;font-weight:600;color:#047857">${esc(h.time)}</td><td style="padding:10px 0;border-top:1px solid #e7e4da"><a href="${esc(h.link)}" style="color:#1a1f1d;font-weight:600;text-decoration:none">${esc(h.caseTitle)}</a><div style="color:#4b5550;font-size:13px">${esc([h.purpose, h.suitNumber, h.court].filter(Boolean).join(' · '))}</div></td></tr>`;

/** To each person assigned to a case, about 24 hours before a hearing. */
export function hearingReminderTemplate(p: {
  name: string;
  firmName: string;
  /** "tomorrow, Tue 14 Jan 2027" or "today, Tue 14 Jan 2027". */
  dayLabel: string;
  hearing: HearingLine;
}): RenderedEmail {
  const h = p.hearing;
  return {
    template: 'hearings.reminder',
    subject: `Hearing ${p.dayLabel.split(',')[0]}: ${h.caseTitle} (${h.purpose}, ${h.time})`,
    text: `Hello ${p.name},\n\nA hearing on one of your ${p.firmName} cases is ${p.dayLabel}:\n\n${hearingText(h)}\n\nOpen the case: ${h.link}\n\nAll times are Lagos time.`,
    html: layout(
      `Hearing ${p.dayLabel}`,
      `<p>Hello ${esc(p.name)}, a hearing on one of your ${esc(p.firmName)} cases is ${esc(p.dayLabel)}:</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${hearingHtml(h)}</table><p style="margin-top:16px"><a href="${esc(h.link)}" style="display:inline-block;background:#047857;color:#ffffff;padding:12px 20px;border-radius:6px;font-weight:600;text-decoration:none">Open the case</a></p><p style="color:#4b5550;font-size:13px">All times are Lagos time.</p>`,
    ),
  };
}

/** 7:00 am Lagos: the day's hearings. Admins get the whole firm's, others their own cases'. */
export function dailyDigestTemplate(p: {
  name: string;
  firmName: string;
  dateLabel: string;
  hearings: HearingLine[];
  link: string;
}): RenderedEmail {
  const n = p.hearings.length;
  const count = `${n} hearing${n === 1 ? '' : 's'}`;
  return {
    template: 'hearings.daily-digest',
    subject: `Today in court: ${count} · ${p.dateLabel}`,
    text: `Good morning ${p.name},\n\n${p.firmName} has ${count} today (${p.dateLabel}):\n\n${p.hearings.map((h) => `- ${hearingText(h)}`).join('\n\n')}\n\nSee them all: ${p.link}\n\nAll times are Lagos time.`,
    html: layout(
      `Today in court: ${count}`,
      `<p>Good morning ${esc(p.name)}. Here is ${esc(p.dateLabel)} for ${esc(p.firmName)}:</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${p.hearings.map(hearingHtml).join('')}</table><p style="margin-top:16px"><a href="${esc(p.link)}" style="color:#047857;font-weight:600">See all hearings</a></p><p style="color:#4b5550;font-size:13px">All times are Lagos time.</p>`,
    ),
  };
}

/** Sent after someone changes their password from Settings (decision 5, 2 Jan). */
export function passwordChangedTemplate(name: string, resetUrl: string): RenderedEmail {
  const first = name.split(' ')[0] ?? name;
  return {
    template: 'auth.password-changed',
    subject: 'Your Gaskiya password was changed',
    text: `Hello ${first},\n\nYour Gaskiya password was just changed, and your other devices were logged out.\n\nIf this wasn't you, reset your password now: ${resetUrl}`,
    html: layout(
      'Your password was changed',
      `<p>Hello ${esc(first)},</p><p>Your Gaskiya password was just changed, and your other devices were logged out.</p><p style="color:#4b5550;font-size:13px">If this wasn't you, <a href="${esc(resetUrl)}" style="color:#047857">reset your password now</a>.</p>`,
    ),
  };
}

/** To a firm's Admins when a renewal payment fails (SPEC: 7 days' grace, then read-only). */
export function paymentFailedTemplate(p: {
  firmName: string;
  /** "Tue 14 Jan 2027" */
  graceUntil: string;
  link: string;
}): RenderedEmail {
  return billing({
    template: 'billing.payment-failed',
    subject: `Payment for ${p.firmName}'s Gaskiya plan didn't go through`,
    text: `Hello,\n\nWe couldn't take the renewal payment for ${p.firmName}'s Gaskiya plan. Everything keeps working until ${p.graceUntil}. After that, Gaskiya becomes read-only until a payment goes through.\n\nPay now in Settings → Billing: ${p.link}`,
    html: layout(
      "Your renewal payment didn't go through",
      `<p>We couldn't take the renewal payment for ${esc(p.firmName)}'s Gaskiya plan. Everything keeps working until <strong>${esc(p.graceUntil)}</strong>. After that, Gaskiya becomes read-only until a payment goes through.</p><p><a href="${esc(p.link)}" style="color:#047857;font-weight:600">Pay now</a></p>`,
    ),
  });
}

/**
 * SPEC "Founding firms": to a founding firm's Admins 30 and 7 days before its price steps down
 * from 50% to 25% off.
 */
export function foundingStepDownTemplate(p: {
  firmName: string;
  /** "₦12,500 to ₦18,750 a month" (or "₦12,500 a month to ₦187,500 a year"). */
  change: string;
  /** "Tue 14 Jan 2027" */
  on: string;
  link: string;
}): RenderedEmail {
  const line = `Your founding price changes from ${p.change} on ${p.on}. You keep 25% off for as long as you stay subscribed.`;
  return billing({
    template: 'billing.founding-step-down',
    subject: `${p.firmName}'s founding price changes on ${p.on}`,
    text: `Hello,\n\n${line}\n\nThank you for being one of Gaskiya's founding firms. See your plan in Settings → Billing: ${p.link}`,
    html: layout(
      'Your founding price is changing',
      `<p>${esc(line)}</p><p>Thank you for being one of Gaskiya's founding firms.</p><p><a href="${esc(p.link)}" style="color:#047857;font-weight:600">See your plan</a></p>`,
    ),
  });
}

/** What a trial email says while online payment isn't open (PAYMENTS_DRIVER=off). */
const PAYMENTS_SOON =
  "Paying online opens soon. Until then, reply to this email and we'll keep your trial going.";

/**
 * To a firm's Admins when the trial ends without a plan, or a paid plan ends. While online payment
 * isn't open, it asks them to reply for more trial time instead of choosing a plan.
 */
export function subscriptionEndedTemplate(p: {
  firmName: string;
  trial: boolean;
  link: string;
  paymentsOpen?: boolean;
}): RenderedEmail {
  const what = p.trial ? 'free trial' : 'Gaskiya plan';
  const open = p.paymentsOpen ?? true;
  return billing({
    template: 'billing.ended',
    subject: `${p.firmName}'s ${what} has ended`,
    text: `Hello,\n\n${p.firmName}'s ${what} has ended, so Gaskiya is now read-only: everyone can still see cases, hearings and documents, but nothing can be added or changed.\n\n${open ? `Choose a plan to carry on: ${p.link}` : PAYMENTS_SOON}`,
    html: layout(
      `Your ${what} has ended`,
      `<p>${esc(p.firmName)}'s ${what} has ended, so Gaskiya is now read-only: everyone can still see cases, hearings and documents, but nothing can be added or changed.</p>${open ? `<p><a href="${esc(p.link)}" style="color:#047857;font-weight:600">Choose a plan</a></p>` : `<p>${esc(PAYMENTS_SOON)}</p>`}`,
    ),
  });
}

/** To a firm's Admins when Gaskiya extends their trial from the console (30 Dec 2026). */
export function trialExtendedTemplate(p: {
  firmName: string;
  /** "Tue 19 Jan 2027": the last day of the trial. */
  endsOn: string;
  link: string;
  paymentsOpen: boolean;
}): RenderedEmail {
  const next = p.paymentsOpen
    ? `Choose a plan any time before then to keep everything working: ${p.link}`
    : 'Paying online opens soon; we will let you know before your trial ends.';
  return billing({
    template: 'billing.trial_extended',
    subject: `${p.firmName}'s free trial now runs to ${p.endsOn}`,
    text: `Hello,\n\nWe've extended ${p.firmName}'s free trial on Gaskiya. Everything keeps working until the end of ${p.endsOn}.\n\n${next}`,
    html: layout(
      'Your free trial has been extended',
      `<p>We've extended ${esc(p.firmName)}'s free trial on Gaskiya. Everything keeps working until the end of <strong>${esc(p.endsOn)}</strong>.</p>${
        p.paymentsOpen
          ? `<p><a href="${esc(p.link)}" style="color:#047857;font-weight:600">Choose a plan</a> any time before then to keep everything working.</p>`
          : `<p>Paying online opens soon; we will let you know before your trial ends.</p>`
      }`,
    ),
  });
}

// ───────────── Two-step login ─────────────

const notice = (
  template: string,
  subject: string,
  name: string,
  lines: string[],
  warning = '',
): RenderedEmail => {
  const first = name.split(' ')[0] ?? name;
  return {
    template,
    subject,
    text: `Hello ${first},\n\n${lines.join('\n\n')}${warning ? `\n\n${warning}` : ''}`,
    html: layout(
      subject.replace(/^Your Gaskiya /, '').replace(/^./, (c) => c.toUpperCase()),
      `<p>Hello ${esc(first)},</p>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}${warning ? `<p style="color:#4b5550;font-size:13px">${esc(warning)}</p>` : ''}`,
    ),
  };
};

const notYou = (resetUrl: string) =>
  `If this wasn't you, reset your password now (${resetUrl}) and tell your firm's Admin.`;

export function twoStepOnTemplate(name: string, resetUrl: string): RenderedEmail {
  return notice(
    'auth.two-step-on',
    'Two-step login is on for your Gaskiya account',
    name,
    [
      'From now on, logging in asks for a code from your authenticator app after your password.',
      'Keep your backup codes somewhere safe. Each one works once if you lose your phone.',
    ],
    notYou(resetUrl),
  );
}

export function twoStepOffTemplate(name: string, resetUrl: string): RenderedEmail {
  return notice(
    'auth.two-step-off',
    'Two-step login is off for your Gaskiya account',
    name,
    ['Two-step login was turned off. Logging in now needs only your password.'],
    notYou(resetUrl),
  );
}

export function backupCodeUsedTemplate(
  name: string,
  left: number,
  resetUrl: string,
): RenderedEmail {
  return notice(
    'auth.backup-code-used',
    'A backup code was used to log in to Gaskiya',
    name,
    [
      `Someone logged in to your account with one of your backup codes. You have ${left} left.`,
      left <= 3
        ? 'Make new backup codes in Settings → Your account, so you don’t run out.'
        : 'You can make new backup codes any time in Settings → Your account.',
    ],
    notYou(resetUrl),
  );
}

export function twoStepResetTemplate(p: {
  name: string;
  adminName: string;
  firmName: string;
  resetUrl: string;
}): RenderedEmail {
  return notice(
    'auth.two-step-reset',
    'Your Gaskiya two-step login was reset',
    p.name,
    [
      `${p.adminName}, an Admin at ${p.firmName}, reset two-step login on your account. Your authenticator app's old code and your backup codes no longer work.`,
      'Set it up again in Settings → Your account. If your firm requires it, you’ll be asked to set it up the next time you log in.',
    ],
    `If you didn't ask for this, reset your password now (${p.resetUrl}) and contact ${p.firmName}.`,
  );
}

/** To Admins of the person's other firms: a reset elsewhere also removed it for this firm. */
export function twoStepResetElsewhereTemplate(p: {
  name: string;
  personName: string;
  firmName: string;
}): RenderedEmail {
  return notice(
    'auth.two-step-reset-elsewhere',
    `${p.personName}'s two-step login was reset`,
    p.name,
    [
      `An Admin at another firm ${p.personName} belongs to reset their two-step login, after they lost access to their authenticator app. Two-step login is set per person, so it is now off for their work at ${p.firmName} too.`,
      `They've been asked to set it up again. If ${p.firmName} requires two-step login, they can't open the firm until they do.`,
    ],
    `If this looks wrong, talk to ${p.personName} before they next log in.`,
  );
}

export function fileBlockedTemplate(p: {
  name: string;
  fileName: string;
  uploadedByName: string;
  caseTitle: string;
  caseUrl: string;
}): RenderedEmail {
  return notice('documents.blocked', 'A file was blocked on Gaskiya: a virus was found', p.name, [
    `“${p.fileName}”, uploaded by ${p.uploadedByName} to ${p.caseTitle}, contained a virus. Gaskiya deleted the file, so nobody can open it.`,
    'If it came from a client or another firm, ask them for a clean copy, and check the computer it was uploaded from.',
    `The case: ${p.caseUrl}`,
  ]);
}

export function storageWarningTemplate(p: {
  name: string;
  firmName: string;
  level: number;
  used: string;
  limit: string;
  trashUrl: string;
  storageUrl: string;
  billingUrl: string;
}): RenderedEmail {
  const nearlyFull = p.level >= 95;
  return notice(
    'storage.warning',
    nearlyFull
      ? `${p.firmName} has almost no storage left on Gaskiya`
      : `${p.firmName} has used ${p.level}% of its Gaskiya storage`,
    p.name,
    [
      `${p.firmName} has used ${p.used} of ${p.limit} (${p.level}% or more).${nearlyFull ? ' When it is full, nobody can upload documents until space is freed.' : ''}`,
      ...storageWays(p),
    ],
  );
}

/** Weekly, while a firm stays at 95% or more of its storage (decided 29 Dec 2026). */
export function storageReminderTemplate(p: {
  name: string;
  firmName: string;
  percent: number;
  used: string;
  limit: string;
  trashUrl: string;
  storageUrl: string;
  billingUrl: string;
}): RenderedEmail {
  return notice(
    'storage.reminder',
    `${p.firmName} is still almost out of storage on Gaskiya`,
    p.name,
    [
      `${p.firmName} is using ${p.used} of ${p.limit} (${p.percent}%). When it is full, nobody can upload documents until space is freed.`,
      ...storageWays(p),
    ],
    'We send this once a week while your firm uses 95% or more of its storage.',
  );
}

/** 7 days and 1 day before a trial ends, when the firm stores more than its next plan allows. */
export function storageTrialTemplate(p: {
  name: string;
  firmName: string;
  endsOn: string;
  shortfall: string;
  trashUrl: string;
  storageUrl: string;
  billingUrl: string;
}): RenderedEmail {
  return notice(
    'storage.trial-ending',
    `${p.firmName}: free some storage before your Gaskiya trial ends`,
    p.name,
    [
      `Your free trial ends on ${p.endsOn}. ${p.shortfall}`,
      'After the trial, nobody can upload documents until your firm fits its plan’s storage. Everything already uploaded stays.',
      ...storageWays(p),
    ],
  );
}

/** How to free space or get more: the same lines in every storage email. */
const storageWays = (p: { trashUrl: string; storageUrl: string; billingUrl: string }) => [
  `To free space, delete documents for good in Trash (Delete forever, or Empty Trash): ${p.trashUrl}. Documents moved to Trash still count until they are deleted for good.`,
  `See what uses your storage, or add a storage pack: ${p.storageUrl}`,
  `Or move to a bigger plan: ${p.billingUrl}`,
];

/** SPEC "Storage packs": to the Admins when a pack is bought. */
export function storagePackBoughtTemplate(p: {
  name: string;
  firmName: string;
  /** "+25 GB" */
  pack: string;
  /** "₦5,000 a month" */
  price: string;
  /** "Tue 14 Jan 2027" */
  renewsOn: string;
  byName: string;
  storageUrl: string;
}): RenderedEmail {
  return billing(
    notice('storage.pack-bought', `${p.pack} of storage added for ${p.firmName}`, p.name, [
      `${p.byName} added a ${p.pack} storage pack for ${p.firmName}, at ${p.price}. It renews on ${p.renewsOn} on the plan's card; Paystack emails a receipt for each payment.`,
      `See your storage and packs, or stop a pack renewing: ${p.storageUrl}`,
    ]),
  );
}

/** A pack's renewal payment failed: it keeps counting until the grace ends. */
export function storagePackFailedTemplate(p: {
  name: string;
  firmName: string;
  pack: string;
  /** "Tue 14 Jan 2027" */
  graceUntil: string;
  billingUrl: string;
  storageUrl: string;
}): RenderedEmail {
  return billing(
    notice(
      'storage.pack-payment-failed',
      `Payment for ${p.firmName}'s ${p.pack} storage pack didn't go through`,
      p.name,
      [
        `We couldn't take the renewal payment for ${p.firmName}'s ${p.pack} storage pack. The extra storage keeps counting until ${p.graceUntil}; after that it stops, and uploads are blocked if the firm is over its limit. Nothing is deleted.`,
        `Update the card in Settings → Billing: ${p.billingUrl}`,
        `Your storage and packs: ${p.storageUrl}`,
      ],
    ),
  );
}

/** A pack stopped counting (it was stopped, or its payment never went through). */
export function storagePackEndedTemplate(p: {
  name: string;
  firmName: string;
  pack: string;
  used: string;
  limit: string;
  storageUrl: string;
}): RenderedEmail {
  return billing(
    notice('storage.pack-ended', `${p.firmName}'s ${p.pack} storage pack has ended`, p.name, [
      `${p.firmName}'s ${p.pack} storage pack has ended. The firm now uses ${p.used} of ${p.limit}. Nothing is deleted; if the firm is over its limit, uploads are blocked until space is freed or storage is added.`,
      `Your storage and packs: ${p.storageUrl}`,
    ]),
  );
}

export function memberRemovedTemplate(p: {
  name: string;
  firmName: string;
  loginUrl: string;
}): RenderedEmail {
  return notice(
    'members.removed',
    `You no longer have access to ${p.firmName} on Gaskiya`,
    p.name,
    [
      `An Admin at ${p.firmName} has removed you from the firm on Gaskiya, so you can no longer see its cases, clients or documents.`,
      'Your Gaskiya account is still there. If you belong to other firms, you can carry on using them.',
      `If you think this is a mistake, contact an Admin at ${p.firmName}. Sign in: ${p.loginUrl}`,
    ],
  );
}

export function memberReactivatedTemplate(p: {
  name: string;
  firmName: string;
  firmUrl: string;
}): RenderedEmail {
  return notice(
    'members.reactivated',
    `You have access to ${p.firmName} on Gaskiya again`,
    p.name,
    [
      `An Admin at ${p.firmName} has given you back access on Gaskiya. Sign in with your usual email and password.`,
      `Open ${p.firmName}: ${p.firmUrl}`,
    ],
  );
}

export function twoStepRequiredTemplate(p: {
  name: string;
  firmName: string;
  adminName: string;
  setupUrl: string;
}): RenderedEmail {
  return notice('firm.two-step-required', `${p.firmName} now requires two-step login`, p.name, [
    `${p.adminName} has made two-step login compulsory for everyone at ${p.firmName}. It keeps client files safe even if a password is guessed or leaked.`,
    'You will need an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator. Setting it up takes about two minutes.',
    `The next time you open Gaskiya, you will be asked to set it up before you carry on. Or do it now: ${p.setupUrl}`,
  ]);
}

/** Sent to the NEW address. */
export function changeEmailCodeTemplate(name: string, code: string): RenderedEmail {
  const first = name.split(' ')[0] ?? name;
  return {
    template: 'auth.change-email',
    subject: `${code} is your Gaskiya code`,
    text: `Hello ${first},\n\nEnter ${code} in Gaskiya to make this your sign-in email. It expires in 1 hour.\n\nIf you didn't ask for this, ignore this email. Nothing changes without the code.`,
    html: layout(
      'Confirm your new email',
      `<p>Hello ${esc(first)},</p><p>Enter this code in Gaskiya to make this your sign-in email. It expires in 1 hour.</p>${codeBlock(code)}<p style="color:#4b5550;font-size:13px">If you didn't ask for this, ignore this email. Nothing changes without the code.</p>`,
    ),
  };
}

/** Sent to the new address when it already has an account: no code, and the asker isn't told. */
export function changeEmailInUseTemplate(): RenderedEmail {
  return notice('auth.change-email-in-use', 'Someone tried to use this email on Gaskiya', 'there', [
    'Someone asked to move their Gaskiya sign-in to this email address. This address already has a Gaskiya account, so nothing changed.',
    'If it was you, use a different address, or sign in to the account that already uses this one.',
  ]);
}

/** Sent to the OLD address once the change is done. */
export function emailChangedTemplate(
  name: string,
  newEmail: string,
  resetUrl: string,
): RenderedEmail {
  return notice('auth.email-changed', 'Your Gaskiya sign-in email was changed', name, [
    `Your Gaskiya sign-in email is now ${newEmail}. Use it the next time you log in. Your other devices have been signed out.`,
    `If you didn't do this, someone may have your password. Contact your firm's Admin straight away, or reset your password from the new address: ${resetUrl}`,
  ]);
}

/** After a payment left the firm over its seats (someone joined between choosing and paying). */
export function seatsOverTemplate(p: {
  firmName: string;
  limit: number;
  over: number;
  cancelledInvites: string[];
  membersUrl: string;
}): RenderedEmail {
  const lines = [
    `${p.firmName}'s new plan has ${p.limit} seat${p.limit === 1 ? '' : 's'}, but more people were added between choosing it and paying.`,
  ];
  if (p.cancelledInvites.length)
    lines.push(
      `To make room, these pending invites were cancelled: ${p.cancelledInvites.join(', ')}. You can invite them again once there is a free seat.`,
    );
  if (p.over > 0)
    lines.push(
      `The firm is still ${p.over} seat${p.over === 1 ? '' : 's'} over. Everyone keeps access for now, but nobody new can be added until you remove ${p.over} ${p.over === 1 ? 'person' : 'people'}: ${p.membersUrl}`,
    );
  return billing(
    notice(
      'billing.seats-over',
      `${p.firmName} has more people than its plan allows`,
      'there',
      lines,
    ),
  );
}

/** Trial welcome tips: day 1, 3 and 7 after sign-up, one tip each. */
export function welcomeTipTemplate(p: {
  day: 1 | 3 | 7;
  name: string;
  firmName: string;
  /** Signed up as a firm (team), not "Just me". */
  team: boolean;
  daysLeft: number;
  url: (path: string) => string;
  /** False while online payment isn't open: no "choose a plan" line. */
  paymentsOpen?: boolean;
}): RenderedEmail {
  const footer = 'You get three short tips like this during your free trial.';
  const left = `${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'}`;
  if (p.day === 1)
    return notice('onboarding.welcome-1', 'Tip: add your next court date to Gaskiya', p.name, [
      `Welcome to Gaskiya. The quickest way to see what it does: add one case and its next hearing.`,
      'Everyone assigned to the case gets an email the day before, with the court, time and suit number. After the hearing, record what happened and the next date in one step.',
      `Add a case: ${p.url('/cases/new')}`,
      footer,
    ]);
  if (p.day === 3)
    return p.team
      ? notice('onboarding.welcome-3', 'Tip: bring your team into Gaskiya', p.name, [
          `Invite the lawyers and staff at ${p.firmName}. Each person gets their own login, and Lawyers and Staff see only the cases they are assigned to.`,
          'Invites are links that work for 7 days. No password is ever sent by email.',
          `Invite someone: ${p.url('/settings/members')}`,
          footer,
        ])
      : notice('onboarding.welcome-3', 'Tip: keep documents with the case', p.name, [
          'Upload processes, motions and judgments to each case, or photograph a hearing notice with your phone at court.',
          'Gaskiya reads the words inside PDFs and Word files, so search finds a document by what it says, not only its name.',
          `Open your cases: ${p.url('/cases')}`,
          footer,
        ]);
  return notice('onboarding.welcome-7', 'Tip: protect client files with two-step login', p.name, [
    'Turn on two-step login: after your password, Gaskiya asks for a code from an app on your phone, so a stolen password alone can’t open your files. Admins can require it for everyone.',
    `Set it up in Your account: ${p.url('/settings/account')}`,
    (p.paymentsOpen ?? true)
      ? `Your free trial has ${left} left. Choose a plan any time to keep everything working: ${p.url('/settings/billing')}`
      : `Your free trial has ${left} left. ${PAYMENTS_SOON}`,
    footer,
  ]);
}

/** To every active member when an Admin closes the firm. */
export function firmClosedTemplate(p: {
  name: string;
  firmName: string;
  adminName: string;
  purgeOn: string;
  isAdmin: boolean;
  firmUrl: string;
}): RenderedEmail {
  return notice('firm.closed', `${p.firmName} has been closed on Gaskiya`, p.name, [
    `${p.adminName} has closed ${p.firmName} on Gaskiya. Its clients, cases, hearings, notes and documents can no longer be opened, and no more reminders will be sent.`,
    `Everything will be deleted for good on ${p.purgeOn}.`,
    p.isAdmin
      ? `As an Admin, you can reopen it before then and everything comes back as it was: ${p.firmUrl}`
      : `If this was a mistake, ask an Admin of ${p.firmName} to reopen it before then.`,
  ]);
}

/** To every active member when an Admin reopens a closed firm. */
export function firmReopenedTemplate(p: {
  name: string;
  firmName: string;
  adminName: string;
  firmUrl: string;
}): RenderedEmail {
  return notice('firm.reopened', `${p.firmName} is open again on Gaskiya`, p.name, [
    `${p.adminName} has reopened ${p.firmName}. Nothing was deleted: its clients, cases, hearings, notes and documents are back as they were.`,
    `Open it here: ${p.firmUrl}`,
  ]);
}

export function enterpriseEnquiryTemplate(p: {
  name: string;
  firmName: string;
  email: string;
  phone: string | null;
  firmSize: string;
  message: string | null;
  /** Set when an Admin sent it from inside an existing firm. */
  fromFirm: { name: string; slug: string } | null;
}): RenderedEmail {
  const rows: [string, string][] = [
    ['Name', p.name],
    ['Firm', p.firmName],
    ['Email', p.email],
    ['Phone', p.phone ?? 'Not given'],
    ['Size', p.firmSize],
    ...(p.fromFirm
      ? ([['Gaskiya firm', `${p.fromFirm.name} (${p.fromFirm.slug})`]] as [string, string][])
      : []),
  ];
  const message = p.message ?? 'No message.';
  return {
    template: 'enterprise-enquiry',
    subject: `Enterprise enquiry: ${p.firmName}`,
    replyTo: p.email,
    text: `${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${message}\n\nReply to this email to answer ${p.name}.`,
    html: layout(
      'New Enterprise enquiry',
      `<table role="presentation" style="font-size:15px;line-height:1.6">${rows
        .map(
          ([k, v]) =>
            `<tr><td style="padding-right:16px;color:#4b5550">${esc(k)}</td><td>${esc(v)}</td></tr>`,
        )
        .join(
          '',
        )}</table><p style="white-space:pre-wrap;margin-top:16px">${esc(message)}</p><p style="color:#4b5550">Reply to this email to answer ${esc(p.name)}.</p>`,
    ),
  };
}

/**
 * To a firm's client, when a lawyer ticks "Tell the client" (decided 28 Dec 2026). The same fixed
 * words as the SMS: no note text, no adjournment reason. Replies go to the firm, not Gaskiya.
 */
export function clientUpdateTemplate(p: {
  firmName: string;
  firmEmail: string;
  /** The fixed sentence from clientUpdateText(). */
  text: string;
}): RenderedEmail {
  return {
    template: 'client.hearing-update',
    subject: `${p.firmName}: update on your matter`,
    replyTo: p.firmEmail,
    text: `${p.text}\n\nAll times are Lagos time. To ask about your matter, reply to this email to reach ${p.firmName}.`,
    html: layout(
      'Update on your matter',
      `<p style="font-size:15px;line-height:1.6">${esc(p.text)}</p><p style="color:#4b5550;font-size:13px">All times are Lagos time.</p>`,
      `To ask about your matter, reply to this email to reach ${esc(p.firmName)}. Sent for ${esc(p.firmName)} by Gaskiya.`,
    ),
  };
}

export interface InvoiceEmailFacts {
  firmName: string;
  firmEmail: string;
  clientName: string;
  number: string;
  /** "₦250,000.00" */
  total: string;
  balance: string;
  /** "Tue 14 Jan 2027" */
  dueDate: string;
  bank: { name: string | null; accountName: string | null; accountNumber: string | null };
}

function payLines(f: InvoiceEmailFacts): { text: string; html: string } {
  const lines = [
    f.bank.name ? `Bank: ${f.bank.name}` : null,
    f.bank.accountName ? `Account name: ${f.bank.accountName}` : null,
    f.bank.accountNumber ? `Account number: ${f.bank.accountNumber}` : null,
  ].filter((l): l is string => !!l);
  if (!lines.length) return { text: '', html: '' };
  const ref = `Please use ${f.number} as the payment reference.`;
  return {
    text: `\n\nHow to pay\n${lines.join('\n')}\n${ref}`,
    html: `<p style="margin:16px 0 4px;font-weight:600">How to pay</p><p style="margin:0">${lines.map(esc).join('<br>')}</p><p style="color:#4b5550;font-size:13px">${esc(ref)}</p>`,
  };
}

const invoiceFooter = (firmName: string) =>
  `Questions about this invoice? Reply to this email to reach ${esc(firmName)}. Sent for ${esc(firmName)} by Gaskiya.`;

/** The invoice to the client, with its PDF attached. Replies go to the firm. */
export function invoiceTemplate(f: InvoiceEmailFacts): RenderedEmail {
  const first = f.clientName;
  const pay = payLines(f);
  return {
    template: 'invoice.sent',
    subject: `Invoice ${f.number} from ${f.firmName}`,
    replyTo: f.firmEmail,
    text: `Dear ${first},\n\nPlease find attached invoice ${f.number} from ${f.firmName} for ${f.total}, due on ${f.dueDate}.${pay.text}\n\nReply to this email to reach ${f.firmName}.`,
    html: layout(
      `Invoice ${f.number}`,
      `<p>Dear ${esc(first)},</p><p>Please find attached invoice <strong>${esc(f.number)}</strong> from ${esc(f.firmName)} for <strong>${esc(f.total)}</strong>, due on ${esc(f.dueDate)}.</p>${pay.html}`,
      invoiceFooter(f.firmName),
    ),
  };
}

/** Overdue reminder: the day after the due date, then 7 and 14 days later (at most 3). */
export function invoiceReminderTemplate(f: InvoiceEmailFacts): RenderedEmail {
  const pay = payLines(f);
  return {
    template: 'invoice.overdue-reminder',
    subject: `Reminder: invoice ${f.number} from ${f.firmName} is overdue`,
    replyTo: f.firmEmail,
    text: `Dear ${f.clientName},\n\nThis is a reminder that invoice ${f.number} from ${f.firmName} was due on ${f.dueDate}. The balance is ${f.balance}. The invoice is attached.${pay.text}\n\nIf you have already paid, thank you, and please ignore this email. Reply to this email to reach ${f.firmName}.`,
    html: layout(
      `Invoice ${f.number} is overdue`,
      `<p>Dear ${esc(f.clientName)},</p><p>This is a reminder that invoice <strong>${esc(f.number)}</strong> from ${esc(f.firmName)} was due on ${esc(f.dueDate)}. The balance is <strong>${esc(f.balance)}</strong>. The invoice is attached.</p>${pay.html}<p style="color:#4b5550;font-size:13px">If you have already paid, thank you, and please ignore this email.</p>`,
      invoiceFooter(f.firmName),
    ),
  };
}

const antiPhishing = `<p style="margin:16px 0 0;padding:10px 12px;background:#f7f5ee;border-radius:6px;font-size:13px;color:#1a1f1d"><strong>${esc(ANTI_PHISHING_LINE)}</strong></p>`;

/** The client's case update link, emailed by the firm (SPEC "Case update link"). */
export function caseLinkTemplate(p: {
  firmName: string;
  firmEmail: string;
  clientTitle: string;
  url: string;
}): RenderedEmail {
  return {
    template: 'client.case-link',
    subject: `${p.firmName}: follow your matter online`,
    replyTo: p.firmEmail,
    text: `${p.firmName} has given you a link to follow your matter "${p.clientTitle}": the court, its status and the next hearing date.\n\nOpen it here: ${p.url}\n\nEach time you open it, we email you a 6-digit code to enter. The link works for 90 days.\n\n${ANTI_PHISHING_LINE}\n\nTo ask about your matter, reply to this email to reach ${p.firmName}.`,
    html: layout(
      'Follow your matter online',
      `<p>${esc(p.firmName)} has given you a link to follow your matter <strong>${esc(p.clientTitle)}</strong>: the court, its status and the next hearing date.</p><p><a href="${esc(p.url)}" style="display:inline-block;background:#047857;color:#ffffff;padding:10px 16px;border-radius:6px;text-decoration:none;font-weight:600">Open your case update</a></p><p style="color:#4b5550;font-size:13px">Each time you open it, we email you a 6-digit code to enter. The link works for 90 days.</p>${antiPhishing}`,
      `To ask about your matter, reply to this email to reach ${esc(p.firmName)}. Sent for ${esc(p.firmName)} by Gaskiya.`,
    ),
  };
}

/** The 6-digit code for one visit to a case update link. */
export function caseLinkCodeTemplate(p: {
  firmName: string;
  firmEmail: string;
  code: string;
}): RenderedEmail {
  return {
    template: 'client.case-link-code',
    replyTo: p.firmEmail,
    subject: `${p.code} is your code to view your case update`,
    text: `Your code to view your case update from ${p.firmName} is ${p.code}. It expires in ${CASE_LINK_CODE_MINUTES} minutes.\n\n${ANTI_PHISHING_LINE}\n\nIf you didn't open the link, you can ignore this email.`,
    html: layout(
      'Your code',
      `<p>Enter this code to view your case update from ${esc(p.firmName)}. It expires in ${CASE_LINK_CODE_MINUTES} minutes.</p>${codeBlock(p.code)}${antiPhishing}<p style="color:#4b5550;font-size:13px">If you didn't open the link, you can ignore this email.</p>`,
      `Sent for ${esc(p.firmName)} by Gaskiya.`,
    ),
  };
}

/** An Excel import finished (decided 29 Dec 2026): counts only, never client names. */
export function importDoneTemplate(p: {
  name: string;
  firmName: string;
  saved: { clients: number; cases: number; parties: number; hearings: number };
  leftOut: number;
  url: string;
}): RenderedEmail {
  const n = (x: number, one: string, many: string) =>
    `${x.toLocaleString('en-NG')} ${x === 1 ? one : many}`;
  return notice('imports.done', `Your import into ${p.firmName} is done`, p.name, [
    `Gaskiya added ${n(p.saved.clients, 'client', 'clients')}, ${n(p.saved.cases, 'case', 'cases')}, ${n(p.saved.parties, 'party', 'parties')} and ${n(p.saved.hearings, 'hearing', 'hearings')}.`,
    p.leftOut
      ? `${n(p.leftOut, 'row was', 'rows were')} left out because of problems. Fix them in the problem rows file and import it again.`
      : 'No rows were left out.',
    `If something looks wrong, "Undo this import" moves the new cases and clients to Trash for the next 7 days: ${p.url}`,
  ]);
}

/** A non-Admin exported more than 50 rows (decided 29 Dec 2026): counts only. */
export function exportNoticeTemplate(p: {
  name: string;
  firmName: string;
  who: string;
  what: string;
  url: string;
}): RenderedEmail {
  return notice('exports.notice', `${p.who} exported ${p.what} from ${p.firmName}`, p.name, [
    `${p.who} exported ${p.what} from ${p.firmName} on Gaskiya, limited to what they can see.`,
    `You're told because the export has more than 50 rows. Every export is in the audit log: ${p.url}`,
  ]);
}

/**
 * An operator alert to admin@ (decided 30 Dec 2026), alongside Sentry: the renewal guard didn't
 * run, the storage check found rows without their file, the nightly backup failed. Counts and
 * times only, never client data; the details are in Sentry and the console.
 */
export function operatorAlertTemplate(p: { subject: string; lines: string[] }): RenderedEmail {
  return {
    template: 'ops.alert',
    subject: `[Gaskiya alert] ${p.subject}`,
    text: `${p.lines.join('\n\n')}\n\nDetails: Sentry and the operator console (Needs attention).`,
    html: layout(
      p.subject,
      p.lines.map((l) => `<p>${esc(l)}</p>`).join(''),
      'Details: Sentry and the operator console (Needs attention). Sent by Gaskiya’s scheduled jobs.',
    ),
  };
}
