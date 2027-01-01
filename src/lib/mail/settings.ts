/**
 * SES_ROLE_ARN, SES_REGION and SES_TOKEN_AUDIENCE together select SES, for deployments. SMTP_HOST
 * selects SMTP, for local work against a catcher. With both set, SES wins.
 *
 * No imports, so client code that reads a sender's settings pulls in no mail packages.
 */

export type MailTransport =
    | { kind: 'ses'; roleArn: string; region: string; tokenAudience: string }
    | { kind: 'smtp' }
    | { missing: string[] };

const SES_SETTINGS = ['SES_ROLE_ARN', 'SES_REGION', 'SES_TOKEN_AUDIENCE'] as const;

const ANY_TRANSPORT = 'SES_ROLE_ARN/SES_REGION/SES_TOKEN_AUDIENCE or SMTP_HOST';

/**
 * Partial SES settings turn mail off even with SMTP_HOST set, so a deployment never falls back to
 * SMTP unnoticed.
 */
export const mailTransport = (env: Record<string, string | undefined>): MailTransport => {
    const [roleArn, region, tokenAudience] = SES_SETTINGS.map((name) => env[name]?.trim());

    if (roleArn && region && tokenAudience) {
        return { kind: 'ses', roleArn, region, tokenAudience };
    }

    const missing = SES_SETTINGS.filter((name) => !env[name]?.trim());

    if (missing.length < SES_SETTINGS.length) {
        return { missing };
    }

    return env.SMTP_HOST?.trim() ? { kind: 'smtp' } : { missing: [ANY_TRANSPORT] };
};
