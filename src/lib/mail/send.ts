import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer';

import { mailTransport } from './settings.ts';
import { sesTransport, type SesDeps } from './ses.ts';
import { transportOptions } from './smtp.ts';

type Env = Record<string, string | undefined>;

const wordOf = (value: unknown): string | undefined =>
    typeof value === 'string' && /^\w{1,64}$/.test(value) ? value : undefined;

/** Leaves out the transport's message, since a mail server's refusal quotes the recipient. */
class MailError extends Error {
    readonly code: string | undefined;
    readonly responseCode: number | undefined;
    readonly command: string | undefined;

    constructor(error: unknown) {
        const { name, code, responseCode, command } = Object(error) as Record<string, unknown>;
        const reply = typeof responseCode === 'number' ? responseCode : undefined;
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

/** Built once and kept, so the SES transport's AWS credentials outlive one message. */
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

export const sendMail = createSendMail(process.env);
