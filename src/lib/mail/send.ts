import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer';

import { mailTransport } from './settings.ts';
import { sesTransport, type SesDeps } from './ses.ts';
import { transportOptions } from './smtp.ts';

type Env = Record<string, string | undefined>;

const wordOf = (value: unknown): string | undefined =>
    typeof value === 'string' && /^\w{1,64}$/.test(value) ? value : undefined;

/**
 * A send that failed, by the class and code of the transport's error and the
 * SMTP response code and command. The transport's own message and response are
 * left out, since a mail server's refusal quotes the recipient's address.
 */
class MailError extends Error {
    readonly code: string | undefined;
    readonly responseCode: number | undefined;
    readonly command: string | undefined;

    constructor(error: unknown) {
        const { name, code, responseCode, command } = Object(error) as Record<string, unknown>;
        const reply = typeof responseCode === 'number' ? responseCode : undefined;
        // A command nodemailer names, such as `RCPT TO`, and no argument of one.
        const verb =
            typeof command === 'string' ? /^[A-Z]+(?: [A-Z]+)?$/.exec(command)?.[0] : undefined;

        super(
            [
                `mail not sent: ${wordOf(name) ?? 'Error'}`,
                ...(wordOf(code) === undefined ? [] : [`code ${wordOf(code)}`]),
                ...(reply === undefined ? [] : [`SMTP ${reply}`]),
                ...(verb === undefined ? [] : [`at ${verb}`]),
            ].join(', '),
        );
        this.name = name === 'Error' ? 'MailError' : (wordOf(name) ?? 'MailError');
        this.code = wordOf(code);
        this.responseCode = reply;
        this.command = verb;
    }
}

const buildTransport = (env: Env, deps: SesDeps): Transporter => {
    const transport = mailTransport(env);

    if ('missing' in transport) {
        throw new Error(`mail is off: ${transport.missing.join(', ')} unset`);
    }

    return transport.kind === 'ses'
        ? sesTransport(transport, deps)
        : nodemailer.createTransport(transportOptions(env));
};

/**
 * A sender over the transport `env` selects (see ./settings), built on the
 * first send and kept, so the SES transport's AWS credentials outlive one
 * message. A send that fails rejects with an error that quotes nothing the
 * mail server answered. `deps` exist for tests.
 */
export const createSendMail = (
    env: Env,
    deps: SesDeps = {},
): ((message: SendMailOptions) => Promise<void>) => {
    let transport: Transporter | undefined;

    return async (message) => {
        transport ??= buildTransport(env, deps);

        try {
            await transport.sendMail(message);
        } catch (error) {
            throw new MailError(error);
        }
    };
};

/** Sends one message over the site's transport, read from process.env on the first send. */
export const sendMail = createSendMail(process.env);
