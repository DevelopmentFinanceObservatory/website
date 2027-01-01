import { sendMail } from '../mail/send.ts';
import { mailTransport } from '../mail/settings.ts';

// With no mail transport or no FEEDBACK_TO, email is off and the route relies on storage alone.

export const mailerConfigured = (): boolean =>
    !('missing' in mailTransport(process.env)) &&
    Boolean(process.env.FEEDBACK_TO && process.env.FEEDBACK_FROM);

export const sendFeedbackEmail = async (fields: {
    message: string;
    email: string | null;
    page: string | null;
}): Promise<void> => {
    const lines = [
        `Page: ${fields.page ?? 'not given'}`,
        `From: ${fields.email ?? 'not given'}`,
        '',
        fields.message,
    ];

    await sendMail({
        from: process.env.FEEDBACK_FROM,
        to: process.env.FEEDBACK_TO,
        replyTo: fields.email ?? undefined,
        subject: `DFO feedback${fields.page ? ` on ${fields.page}` : ''}`,
        text: lines.join('\n'),
    });
};
