'use client';

import { useState } from 'react';

import styles from './Roadmap.module.scss';

import type { RoadmapArea } from './roadmapData';

import Button from '@/components/atoms/Button/Button';
import Modal from '@/components/molecules/Modal/Modal';
import type { RequestTrack, RoadmapCopy } from '@/lib/cms/content';

/**
 * A request means something different on each track, so the bar and its form
 * say so (QA-17), in the words the CMS holds per track. The keys are the
 * track ids from dfo-docs; a track this does not know takes the data
 * wording, which is the general case. The label is what the message carries
 * into Slack, the table and the mailbox.
 */
const TRACKS: Record<string, { track: RequestTrack; label: string }> = {
    data: { track: 'data', label: '[Data request]' },
    platform: { track: 'platform', label: '[Platform request]' },
    'ai-tools': { track: 'aiTools', label: '[AI tools request]' },
};

/**
 * "Have a request?" — the dark bar over the upcoming items, and the form its
 * button opens. It used to be a mailto, which handed the reader an empty
 * draft and lost every request that never got sent (QA-16).
 */
const RequestBox = ({ area, words }: { area: RoadmapArea; words: RoadmapCopy['request'] }) => {
    const { track, label } = Object.hasOwn(TRACKS, area) ? TRACKS[area]! : TRACKS.data!;
    const copy = words[track];
    const [open, setOpen] = useState(false);
    const [message, setMessage] = useState('');
    const [email, setEmail] = useState('');
    // The honeypot: off-screen, never tabbed into. A bot that fills it gets
    // the same answer as everyone else and learns nothing.
    const [website, setWebsite] = useState('');
    const [sending, setSending] = useState(false);
    const [sent, setSent] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const close = (next: boolean) => {
        setOpen(next);

        if (next) {
            return;
        }

        setError(null);

        // A sent request starts clean next time; an unsent one keeps what
        // was typed, so closing by accident costs nothing.
        if (sent) {
            setSent(false);
            setMessage('');
            setEmail('');
        }
    };

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();

        if (!message.trim() || sending) {
            return;
        }

        setSending(true);
        setError(null);

        try {
            const res = await fetch('/api/feedback', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    message: `${label} ${message.trim()}`,
                    email: email.trim() || undefined,
                    page: location.pathname + location.search,
                    website,
                }),
            });
            const body = (await res.json().catch(() => null)) as { message?: string } | null;

            if (!res.ok) {
                setError(body?.message ?? 'That did not go through. Please try again.');

                return;
            }

            setSent(true);
        } catch {
            setError('That did not go through. Please try again.');
        } finally {
            setSending(false);
        }
    };

    return (
        <>
            <div className={styles.request}>
                <div>
                    <h2 className={styles.requestTitle}>{words.heading}</h2>
                    <p className={styles.requestLead}>{copy.lead}</p>
                </div>
                <Button icon="arrow-up-right" onClick={() => setOpen(true)}>
                    {words.button}
                </Button>
            </div>

            <Modal
                open={open}
                onOpenChange={close}
                title={copy.title}
                placement="center"
                fit
                autoFocus
            >
                {sent ? (
                    <p className={styles.requestDone}>{words.thanks}</p>
                ) : (
                    <form className={styles.requestForm} onSubmit={submit}>
                        <p className={styles.requestFormLead}>{copy.ask}</p>
                        <textarea
                            className={styles.requestMessage}
                            value={message}
                            placeholder={copy.placeholder}
                            aria-label={copy.placeholder}
                            rows={5}
                            onChange={(event) => setMessage(event.target.value)}
                        />
                        <input
                            className={styles.requestEmail}
                            type="email"
                            value={email}
                            placeholder={words.emailPlaceholder}
                            aria-label={words.emailPlaceholder}
                            autoComplete="email"
                            onChange={(event) => setEmail(event.target.value)}
                        />
                        <input
                            className={styles.requestTrap}
                            type="text"
                            tabIndex={-1}
                            autoComplete="off"
                            aria-hidden="true"
                            value={website}
                            onChange={(event) => setWebsite(event.target.value)}
                        />
                        {error && <p className={styles.requestError}>{error}</p>}
                        <button
                            type="submit"
                            className={styles.requestSend}
                            disabled={!message.trim() || sending}
                        >
                            {sending ? 'Sending…' : words.send}
                        </button>
                    </form>
                )}
            </Modal>
        </>
    );
};

export default RequestBox;
