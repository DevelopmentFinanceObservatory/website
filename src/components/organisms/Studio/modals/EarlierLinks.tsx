'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { useCopied } from '../hooks/useCopied';
import { browserLiveDeps } from '../hooks/useLiveCards';
import RemoveQuestion, { type RemoveState } from './RemoveQuestion';
import styles from './ShareModal.module.scss';

import Button from '@/components/atoms/Button/Button';
import type { ShareMark } from '@/lib/chat/history';
import { type EarlierLink, earlierLinks, removeShare } from '@/lib/studio/shareDialog';

const MADE = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short' });

const MODES = { live: 'Live Data', snapshot: 'Snapshot' };

const titleOf = ({ kind, title }: EarlierLink): string =>
    kind === 'card' ? (title ?? 'One card') : kind === 'canvas' ? 'Canvas' : 'Chat + Canvas';

const LinkRow = ({ link }: { link: EarlierLink }) => {
    const path = `/s/${link.address}`;
    const { copied, copy } = useCopied();
    const [asked, setAsked] = useState(false);
    const [state, setState] = useState<RemoveState | 'done'>();
    const nameId = useId();
    const keepRef = useRef<HTMLElement>(null);
    const removeRef = useRef<HTMLElement>(null);
    const doneRef = useRef<HTMLParagraphElement>(null);

    const remove = async () => {
        setState('busy');
        setState(await removeShare(browserLiveDeps.fetch, link.shareId));
    };

    // The keyboard follows the question, its failure and its end.
    useEffect(() => {
        if (state === 'done') doneRef.current?.focus();
        else if (asked && state !== 'busy') keepRef.current?.focus();
    }, [asked, state]);

    return (
        <li className={styles.linkRow}>
            <div id={nameId}>
                <p className={styles.dataTitle}>{titleOf(link)}</p>
                <p className={styles.note}>
                    {[link.mode && MODES[link.mode], MADE.format(link.at)]
                        .filter(Boolean)
                        .join(' · ')}
                </p>
            </div>
            {state === 'done' ? (
                <p ref={doneRef} className={styles.status} role="status" tabIndex={-1}>
                    This link is removed.
                </p>
            ) : asked ? (
                <RemoveQuestion
                    keepRef={keepRef}
                    state={state}
                    onKeep={() => {
                        setAsked(false);
                        setState(undefined);
                        requestAnimationFrame(() => removeRef.current?.focus());
                    }}
                    onRemove={remove}
                />
            ) : (
                <div className={styles.actions}>
                    <Button
                        variant="bordered"
                        small
                        href={path}
                        prefetch={false}
                        target="_blank"
                        aria-describedby={nameId}
                    >
                        Open
                    </Button>
                    <Button
                        variant="bordered"
                        small
                        aria-describedby={nameId}
                        onClick={() => void copy(`${window.location.origin}${path}`)}
                    >
                        {copied ? 'Copied' : 'Copy link'}
                    </Button>
                    <Button
                        variant="bordered"
                        small
                        ref={removeRef}
                        aria-describedby={nameId}
                        onClick={() => setAsked(true)}
                    >
                        Remove
                    </Button>
                </div>
            )}
        </li>
    );
};

/** The links made from the conversation before the Share dialog opened that are
 *  in force, each to open, copy or remove. */
const EarlierLinks = ({ marks }: { marks: readonly ShareMark[] }) => {
    // A link made while the dialog is open shows in its own tab.
    const [earlier] = useState(marks);
    const [links, setLinks] = useState<EarlierLink[] | null>([]);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let left = false;

        void earlierLinks(browserLiveDeps.fetch, earlier).then((read) => {
            if (!left) setLinks(read);
        });

        return () => {
            left = true;
        };
    }, [earlier, attempt]);

    if (links?.length === 0) return null;

    return (
        <div className={styles.share}>
            <hr className={styles.rule} />
            <h3 className={styles.sectionTitle}>Earlier links from this conversation</h3>
            {links ? (
                <ul className={styles.dataList}>
                    {links.map((link) => (
                        <LinkRow key={link.shareId} link={link} />
                    ))}
                </ul>
            ) : (
                <>
                    <p className={styles.error} role="alert">
                        Your earlier links could not be read.
                    </p>
                    <div className={styles.actions}>
                        <Button
                            variant="bordered"
                            small
                            onClick={() => setAttempt((count) => count + 1)}
                        >
                            Try again
                        </Button>
                    </div>
                </>
            )}
        </div>
    );
};

export default EarlierLinks;
