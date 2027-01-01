import { disposableEmailBlocklistSet } from 'disposable-email-domains-js';

import { mailTransport } from '../mail/settings.ts';

/** Minutes a code stays valid. Some corporate mail gateways delay a message for a few minutes. */
export const CODE_MINUTES = 10;

export type EmailSignInConfig = {
    from: string;
    turnstileSiteKey: string;
    turnstileSecretKey: string;
};

const REQUIRED = ['AUTH_EMAIL_FROM', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'];

/** With any setting missing email sign-in stays off, so no code is sent without the bot check. */
export const emailSignInConfig = (
    env: Record<string, string | undefined>,
): EmailSignInConfig | { missing: string[] } => {
    const transport = mailTransport(env);
    const missing = [
        ...('missing' in transport ? transport.missing : []),
        ...REQUIRED.filter((name) => !env[name]?.trim()),
    ];

    if (missing.length > 0) {
        return { missing };
    }

    return {
        from: env.AUTH_EMAIL_FROM!.trim(),
        turnstileSiteKey: env.TURNSTILE_SITE_KEY!.trim(),
        turnstileSecretKey: env.TURNSTILE_SECRET_KEY!.trim(),
    };
};

const THROWAWAY_DOMAINS = disposableEmailBlocklistSet();

export const isThrowawayAddress = (email: string): boolean => {
    const labels = email
        .slice(email.lastIndexOf('@') + 1)
        .trim()
        .toLowerCase()
        .split('.');

    for (let start = 0; start < labels.length - 1; start++) {
        if (THROWAWAY_DOMAINS.has(labels.slice(start).join('.'))) {
            return true;
        }
    }

    return false;
};

/** The email has nothing to click, so a look-alike with a link stands out. */
export const signInCodeMessage = (
    code: string,
): { subject: string; text: string; html: string } => ({
    subject: `${code} is your DFO Studio sign-in code`,
    text: [
        'Your sign-in code for DFO Studio is:',
        '',
        code,
        '',
        `It expires in ${CODE_MINUTES} minutes. If you did not ask for it, you can ignore this email: nobody can sign in without the code.`,
        '',
        'This address does not receive replies.',
        'Development Finance Observatory',
    ].join('\n'),
    html: `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:32px 16px;background:#f6f5ef;font-family:Helvetica,Arial,sans-serif;color:#1f2420;">
    <div style="max-width:420px;margin:0 auto;padding:28px;background:#ffffff;border-radius:10px;">
      <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Your sign-in code for DFO Studio is:</p>
      <p style="margin:0 0 20px;font-size:32px;font-weight:700;letter-spacing:6px;">${code}</p>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.5;">It expires in ${CODE_MINUTES} minutes. If you did not ask for it, you can ignore this email: nobody can sign in without the code.</p>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#6b6f68;">This address does not receive replies. Development Finance Observatory</p>
    </div>
  </body>
</html>`,
});
