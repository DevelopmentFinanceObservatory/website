import type SMTPTransport from 'nodemailer/lib/smtp-transport';

/**
 * The connection must be encrypted. SMTP_SECURE=true selects implicit TLS (port 465), and otherwise
 * a server that does not offer STARTTLS is refused. A sign-in code is sent while the visitor waits,
 * so a stalled server fails within 40 seconds, where nodemailer's limits run to minutes.
 */
export const transportOptions = (
    env: Record<string, string | undefined>,
): SMTPTransport.Options => {
    const secure = env.SMTP_SECURE === 'true';

    return {
        host: env.SMTP_HOST,
        port: Number(env.SMTP_PORT ?? 587),
        secure,
        requireTLS: !secure,
        tls: { minVersion: 'TLSv1.2' },
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
    };
};
