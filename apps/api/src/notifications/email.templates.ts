/**
 * Transactional email content. Plain words, one action each. HTML is kept simple for every
 * mail client; the text version is always sent too.
 */
export interface RenderedEmail {
  template: string;
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function layout(title: string, body: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f7f5ee;font-family:Inter,Arial,sans-serif;color:#1a1f1d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:#0b2f29;color:#ffffff;padding:16px 24px;font-size:18px;font-weight:600">Gaskiya<span style="color:#c8a05a">.</span></td></tr>
<tr><td style="padding:24px"><h1 style="font-size:18px;margin:0 0 12px">${esc(title)}</h1>${body}</td></tr>
</table></td></tr></table></body></html>`;
}

const codeBlock = (code: string) =>
  `<p style="font-size:28px;letter-spacing:6px;font-weight:700;margin:16px 0;color:#0b2f29">${esc(code)}</p>`;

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
