// The secret's placeholder is the literal `disabled`, so configured means "is a URL" and not "is
// set". Non-Slack URLs are accepted so that a test server can stand in for Slack.

export const slackConfigured = (): boolean =>
    /^https?:\/\//.test(process.env.FEEDBACK_SLACK_WEBHOOK_URL ?? '');

export interface FeedbackNotification {
    message: string;
    email: string | null;
    page: string | null;
}

// &, < and > are mrkdwn's only escapes, and a submission is untrusted input.
const escapeMrkdwn = (value: string): string =>
    value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const sendFeedbackSlack = async (note: FeedbackNotification): Promise<void> => {
    const lines = [
        `*New DFO feedback*${note.page ? ` on \`${escapeMrkdwn(note.page)}\`` : ''}`,
        note.email ? `From: ${escapeMrkdwn(note.email)}` : 'From: (no email left)',
        `> ${escapeMrkdwn(note.message).split('\n').join('\n> ')}`,
    ];

    const response = await fetch(process.env.FEEDBACK_SLACK_WEBHOOK_URL!, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: lines.join('\n') }),
    });

    if (!response.ok) {
        throw new Error(`Slack webhook answered ${response.status}`);
    }
};
