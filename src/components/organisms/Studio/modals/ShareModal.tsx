'use client';

import classNames from 'classnames';
import { Fragment, useEffect, useRef, useState } from 'react';

import { useStudioVariant } from '../hooks/studioContext';
import { useCopied } from '../hooks/useCopied';
import { browserLiveDeps } from '../hooks/useLiveCards';
import EarlierLinks from './EarlierLinks';
import PublishPanel from './PublishPanel';
import RemoveQuestion, { type RemoveState } from './RemoveQuestion';
import styles from './ShareModal.module.scss';

import Button from '@/components/atoms/Button/Button';
import Icon from '@/components/atoms/Icon/Icon';
import Modal from '@/components/molecules/Modal/Modal';
import SegmentedTabs from '@/components/molecules/SegmentedTabs/SegmentedTabs';
import { useEmbedFallback } from '@/hooks/useEmbedFallback';
import { useLeaveSignal } from '@/hooks/useLeaveSignal';
import { actionKeys } from '@/lib/actionKeys';
import type { SavedConversation, ShareMark } from '@/lib/chat/history';
import type { ShareMode, StudioShareKind } from '@/lib/chat/shareMode';
import type { CardRef, Widget } from '@/lib/chat/widgets';
import { downloadBlob } from '@/lib/download';
import { track } from '@/lib/events/client';
import { type ShareCopied, shareCopyProps } from '@/lib/events/shareCopy';
import type { StudioDownloadProps } from '@/lib/events/studioDownload';
import { dataWithdrawnText, refusedCardsText } from '@/lib/components/refusedCards';
import { DATASET_FORMATS, type DatasetFormat } from '@/lib/search/searchClient';
import {
    type CardDataOptions,
    CardDownloadError,
    cardDownloadMessage,
    fetchCardData,
    servedOptions,
} from '@/lib/studio/cardDownload';
import { embedFallbackPath, embedPageFallback, embedSnippet } from '@/lib/studio/embedSnippet';
import {
    canvasLinkText,
    guestLinkText,
    openShareLink,
    OWN_WORDS_TEXT,
    removeShare,
    type ShareLink,
    type ShareLinkDeps,
    shareLinkKey,
    shareModeFor,
    sharesOwnWords,
    snapshotShare,
    withdrawalText,
} from '@/lib/studio/shareDialog';

/**
 * The Share dialog, for the whole canvas or one card. Chat + Canvas is always a snapshot, and so is
 * every share without `offerLive`. Links are made lazily, one per tab and mode, and kept until the
 * dialog is opened again. The site checks a live link's data cards first, and makes no share when
 * they cannot show live data.
 *
 * The embed code starts as the frame and a link to the share's page (`embedPageFallback`). Once the
 * share is made, the text that follows the frame is asked for, and a failed or incomplete answer is
 * asked again (`useEmbedFallback`).
 *
 * The server records `share.create` when it makes a link. Copying records `share.copy`, and a saved
 * Data file `studio.download` with `source: 'share_dialog'`.
 */

export type ShareScope =
    | { kind: 'whole' }
    // `tab` is the tab a card's dialog opens on, Link without it.
    | { kind: 'card'; id: string; title: string; tab?: 'link' | 'embed' };

export type ShareDatum = { id: string; title: string; ref: CardRef; kind: Widget['kind'] };

type ShareModalProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    scope: ShareScope;
    title: string;
    data: ShareDatum[];
    // Whether this scope can be shared live, which needs a canvas, or a card, that draws data. Off,
    // there is no mode choice and every link is a snapshot.
    offerLive: boolean;
    createShare: ShareLinkDeps['createShare'];
    // Signed out: the site keeps no write token for the links, so the dialog offers no switch to a
    // snapshot and no removal (`guestLinkText`).
    guest: boolean;
    marks: readonly ShareMark[];
    snapshot: () => SavedConversation | null;
    publish?: {
        widgets: readonly Widget[];
        titleOf: (id: string) => string;
        snapshot: () => Promise<SavedConversation | null>;
    };
};

const WHOLE_TABS = [
    { id: 'conversation', label: 'Chat + Canvas' },
    { id: 'canvas', label: 'Canvas' },
    { id: 'data', label: 'Data' },
] as const;

const CARD_TABS = [
    { id: 'link', label: 'Link' },
    { id: 'embed', label: 'Embed' },
] as const;

const PUBLISH_TAB = { id: 'publish', label: 'Publish' } as const;

const MODE_TABS = [
    { id: 'live', label: 'Live Data' },
    { id: 'snapshot', label: 'Snapshot' },
] as const;

const COPY = {
    conversation:
        'Shares the full conversation and every chart it produced, including the canvas, exactly as it is right now. It opens read-only; whatever you do here afterwards stays with you.',
    conversationOnly:
        'Chat + Canvas is always a snapshot, because the conversation quotes its numbers.',
    card: {
        live: 'Shares this one card, read-only. It shows the latest data whenever the link opens.',
        snapshot: 'Shares this one card, read-only, as it looks right now.',
    },
    embedCard: {
        live: 'Drops this card, read-only, into any page. It shows the latest data whenever the page loads.',
        snapshot: 'Drops this card, read-only, into any page.',
    },
    data: 'The rows behind these cards, one file per card, with their sources and citation unless you untick it.',
    toSnapshot:
        'To stop live updates, make this link a snapshot. Everyone who has the link then sees the numbers it shows now, and they stay that way. This cannot be undone.',
    nowSnapshot: 'This link is now a snapshot. It keeps the numbers it showed when you switched.',
    removed: 'This link is removed. To make a new one, close this dialog and open it again.',
    shareLimit: "This network has made today's links. Try again tomorrow.",
    tooLarge: 'This is too large to share as a link.',
    empty: 'The canvas has no cards to share. Add a card, then share it.',
    refused: 'This cannot be shared as it stands.',
};

const origin = () => (typeof window === 'undefined' ? '' : window.location.origin);

const shareUrl = (id: string) => `${origin()}/s/${id}`;

const DataRow = ({ datum, options }: { datum: ShareDatum; options: CardDataOptions }) => {
    const [downloading, setDownloading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const variant = useStudioVariant();
    const leaveSignal = useLeaveSignal();
    const download = async () => {
        const signal = leaveSignal();

        setDownloading(true);
        setError(null);

        try {
            const { blob, fileName } = await fetchCardData(datum.ref, options, { signal });

            downloadBlob(blob, fileName);
            track('studio.download', {
                ...servedOptions(datum.ref, options),
                kind: datum.kind,
                cardId: datum.ref.component_id,
                shared: false,
                source: 'share_dialog',
                variant,
            } satisfies StudioDownloadProps);
        } catch (caught) {
            if (signal.aborted) return;

            setError(
                caught instanceof CardDownloadError ? caught.message : cardDownloadMessage(null),
            );
        } finally {
            setDownloading(false);
        }
    };

    return (
        <li className={styles.dataRow}>
            <span className={styles.dataTitle}>{datum.title}</span>
            <Button variant="bordered" small onClick={download} disabled={downloading}>
                {downloading ? 'Preparing…' : 'Download'}
            </Button>
            {error && (
                <p className={styles.dataError} role="alert">
                    {error}
                </p>
            )}
        </li>
    );
};

const CopyBox = ({
    value,
    code,
    pending,
    pendingText = 'Creating link…',
    onCopied,
}: {
    value: string;
    code?: boolean;
    pending?: boolean;
    pendingText?: string;
    onCopied: () => void;
}) => {
    const { copied, copy } = useCopied();

    return (
        <div
            className={classNames(styles.box, code && styles.boxCode, pending && styles.boxPending)}
        >
            <span className={styles.boxText}>{pending ? pendingText : value}</span>
            <button
                type="button"
                className={classNames(styles.copy, copied && styles.copied)}
                onClick={async () => {
                    if (await copy(value)) {
                        onCopied();
                    }
                }}
                disabled={pending || !value}
                aria-label={copied ? 'Copied' : 'Copy'}
            >
                <Icon name={copied ? 'check' : 'copy'} />
            </button>
        </div>
    );
};

const ShareModal = ({
    open,
    onOpenChange,
    scope,
    title,
    data,
    offerLive,
    createShare,
    guest,
    marks,
    snapshot,
    publish,
}: ShareModalProps) => {
    const firstTab = scope.kind === 'whole' ? 'conversation' : (scope.tab ?? 'link');
    const [picked, setTab] = useState<string>(firstTab);
    const tab = picked === 'publish' && !publish ? firstTab : picked;
    // Once opened, the Publish form stays in the page, hidden, so its text survives a look at
    // another tab.
    const [published, setPublished] = useState(false);
    const [mode, setMode] = useState<ShareMode>('live');
    // Read again whenever a link can be made, since an answer can redraw a card meanwhile.
    const [saved, setSaved] = useState(() => (open ? snapshot() : null));
    const readSaved = () => setSaved(snapshot());
    const [links, setLinks] = useState<Record<string, ShareLink>>({});
    const [switching, setSwitching] = useState<
        Record<string, 'busy' | 'blocked' | 'refused' | 'failed'>
    >({});
    const [confirming, setConfirming] = useState<string | null>(null);
    const [removing, setRemoving] = useState<Record<string, RemoveState>>({});
    const questionRef = useRef<HTMLDivElement>(null);
    const keepRef = useRef<HTMLElement>(null);
    const removeRef = useRef<HTMLElement>(null);
    const statusRef = useRef<HTMLParagraphElement>(null);
    // Set by "Keep link", since a tab that closes the question keeps the focus.
    const keptRef = useRef(false);
    const [format, setFormat] = useState<DatasetFormat>('csv');
    const [bundle, setBundle] = useState(true);
    const bundled = data.some(({ ref }) => servedOptions(ref, { format, bundle: true }).bundle);

    const cardId = scope.kind === 'card' ? scope.id : undefined;
    const kind: StudioShareKind | null =
        tab === 'publish'
            ? null
            : scope.kind === 'card'
              ? 'card'
              : tab === 'conversation'
                ? 'conversation'
                : tab === 'canvas'
                  ? 'canvas'
                  : null;
    const { choice: hasMode, mode: linkMode } = shareModeFor(offerLive, kind, mode);
    const key = kind ? shareLinkKey(kind, cardId, linkMode) : null;
    const link = key ? links[key] : undefined;
    const id = link?.status === 'ready' ? link.id : undefined;
    // What the share's addresses show. Every call to the site takes its id.
    const address = link?.status === 'ready' ? (link.shareCode ?? link.id) : undefined;
    const failed = link?.status === 'failed';
    const limited = link?.status === 'limited';
    const removed = link?.status === 'removed';
    const refused = link?.status === 'refused' ? link : null;
    const withdrawal = link?.status === 'withdrawn' ? link.withdrawal : null;

    // Keys whose link is being made, in a ref so a re-render sends no second POST.
    const requestedRef = useRef<Set<string>>(new Set());
    // The idempotency key of each link of this opening, which "Try again" repeats.
    const [keys] = useState(actionKeys);

    useEffect(() => {
        if (!open || !key || !kind || key in links || requestedRef.current.has(key)) {
            return;
        }

        requestedRef.current.add(key);
        void openShareLink({ createShare, keys }, { kind, cardId, mode: linkMode }, (next) =>
            setLinks((prev) => ({ ...prev, [key]: next })),
        ).finally(() => requestedRef.current.delete(key));
    }, [open, key, kind, cardId, linkMode, links, createShare, keys]);

    const retryFailed = () => {
        readSaved();
        setLinks((prev) =>
            Object.fromEntries(
                Object.entries(prev).filter(([, other]) => other.status !== 'failed'),
            ),
        );
    };

    const switchTab = (next: string) => {
        setTab(next);
        setConfirming(null);
        setPublished((was) => was || next === 'publish');
        retryFailed();
    };

    const switchMode = (next: ShareMode) => {
        setMode(next);
        setConfirming(null);
        retryFailed();
    };

    const showEmbed = scope.kind === 'whole' ? tab === 'canvas' : tab === 'embed';
    const {
        fallback,
        settled: fallbackSettled,
        forget: forgetFallback,
    } = useEmbedFallback(id ? embedFallbackPath(id) : null, open && showEmbed);

    const makeSnapshot = async () => {
        if (!key || !id || link?.status !== 'ready') {
            return;
        }

        setSwitching((prev) => ({ ...prev, [key]: 'busy' }));

        const result = await snapshotShare(browserLiveDeps.fetch, id);

        if (result === 'done') {
            // The snapshot's fallback differs from the live share's, so it is asked for afresh.
            forgetFallback(embedFallbackPath(id));
            setLinks((prev) => ({
                ...prev,
                [key]: { ...link, mode: 'snapshot' },
            }));
        } else {
            setSwitching((prev) => ({ ...prev, [key]: result }));
        }
    };

    // Asked afresh, so a failure of an earlier attempt is not shown again. A refusal stays, since
    // trying again cannot change it.
    const askToRemove = () => {
        if (!key) {
            return;
        }

        setRemoving(({ [key]: last, ...rest }) =>
            last === 'refused' ? { ...rest, [key]: last } : rest,
        );
        setConfirming(key);
    };

    const removeLink = async () => {
        if (!key || !id) {
            return;
        }

        setRemoving((prev) => ({ ...prev, [key]: 'busy' }));

        const result = await removeShare(browserLiveDeps.fetch, id);

        if (result === 'done') {
            setLinks((prev) => ({ ...prev, [key]: { status: 'removed' } }));
        } else {
            setRemoving((prev) => ({ ...prev, [key]: result }));
        }
    };

    const scopeTabs = scope.kind === 'whole' ? WHOLE_TABS : CARD_TABS;
    const tabs = publish ? [...scopeTabs, PUBLISH_TAB] : scopeTabs;
    const embedTitle = scope.kind === 'card' ? scope.title : title;
    const pending = !!key && !link;
    const showLink = scope.kind === 'whole' ? tab !== 'data' : tab === 'link';
    const shownMode: ShareMode = link?.status === 'ready' ? link.mode : linkMode;
    const canvasText = canvasLinkText(id, shownMode);
    const canSwitch = hasMode && !guest && link?.status === 'ready' && link.mode === 'live';
    const switchState = key ? switching[key] : undefined;
    const switchRefused = switchState === 'blocked' || switchState === 'refused';
    const removeState = key ? removing[key] : undefined;
    const question =
        !key || confirming !== key
            ? null
            : removed
              ? 'removed'
              : id
                ? (removeState ?? 'asked')
                : null;

    // Focus follows the question: to the answer that changes nothing when it is asked or its
    // removal fails, to the line that says the link is gone, and back to the button that asked once
    // the link is kept.
    useEffect(() => {
        const kept = keptRef.current;

        keptRef.current = false;

        if (question === null) {
            if (kept) removeRef.current?.focus();

            return;
        }

        if (question === 'busy') return;

        const [shown, focused] =
            question === 'removed'
                ? [statusRef.current, statusRef.current]
                : [questionRef.current, keepRef.current];

        focused?.focus({ preventScroll: true });
        shown?.scrollIntoView({
            block: 'nearest',
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                ? 'auto'
                : 'smooth',
        });
    }, [question]);

    const status = !hasMode
        ? null
        : withdrawal
          ? withdrawalText(withdrawal, scope.kind === 'card')
          : link?.status === 'ready' && linkMode === 'live' && link.mode === 'snapshot'
            ? COPY.nowSnapshot
            : null;
    const pendingText = pending && linkMode === 'live' ? 'Checking cards…' : undefined;
    const trackCopy = (copied: ShareCopied) => {
        if (kind && link?.status === 'ready') {
            track('share.copy', shareCopyProps({ kind, copied, share: link }));
        }
    };

    return (
        <Modal open={open} onOpenChange={onOpenChange} title="Share" fit>
            <div className={styles.share}>
                <div className={classNames(styles.tabs, publish && styles.tabsClose)}>
                    <SegmentedTabs tabs={tabs} value={tab} onChange={switchTab} />
                </div>

                {publish && published && (
                    <div hidden={tab !== 'publish'}>
                        <PublishPanel
                            scope={scope}
                            title={title}
                            widgets={publish.widgets}
                            titleOf={publish.titleOf}
                            snapshot={publish.snapshot}
                            saved={saved}
                            readSaved={readSaved}
                        />
                    </div>
                )}
                {tab === 'publish' ? null : scope.kind === 'whole' && tab === 'data' ? (
                    <>
                        <p className={styles.copyText}>{COPY.data}</p>
                        {data.length === 0 ? (
                            <p className={styles.empty}>No data cards on the canvas yet.</p>
                        ) : (
                            <>
                                <div className={styles.dataOptions}>
                                    <SegmentedTabs
                                        tabs={DATASET_FORMATS}
                                        value={format}
                                        onChange={(next) => setFormat(next as DatasetFormat)}
                                    />
                                    <label className={styles.dataBundle}>
                                        <input
                                            type="checkbox"
                                            checked={bundle && bundled}
                                            disabled={!bundled}
                                            onChange={(event) => setBundle(event.target.checked)}
                                        />
                                        README, sources and citation (a zip)
                                    </label>
                                </div>
                                <ul className={styles.dataList}>
                                    {data.map((datum) => (
                                        <DataRow
                                            key={datum.id}
                                            datum={datum}
                                            options={{ format, bundle }}
                                        />
                                    ))}
                                </ul>
                            </>
                        )}
                    </>
                ) : (
                    <>
                        {hasMode && (
                            <div className={styles.tabs}>
                                <SegmentedTabs
                                    tabs={MODE_TABS}
                                    value={mode}
                                    onChange={(next) => switchMode(next as ShareMode)}
                                />
                            </div>
                        )}
                        <p className={styles.copyText}>
                            {scope.kind === 'card'
                                ? tab === 'embed'
                                    ? COPY.embedCard[shownMode]
                                    : COPY.card[shownMode]
                                : tab === 'canvas'
                                  ? canvasText.link
                                  : COPY.conversation}
                        </p>
                        {offerLive && kind === 'conversation' && (
                            <p className={styles.note}>{COPY.conversationOnly}</p>
                        )}
                        {saved && kind && sharesOwnWords(saved, kind, cardId) && (
                            <p className={styles.note}>{OWN_WORDS_TEXT}</p>
                        )}
                        {guest && kind && (
                            <p className={styles.note}>
                                {guestLinkText(id, shownMode, saved, kind, cardId)}
                            </p>
                        )}
                        {/* Always present where a link can be live, so a screen reader hears each
                            line as it arrives. */}
                        {hasMode && (
                            <p className={styles.status} role="status">
                                {status}
                            </p>
                        )}
                        {failed && (
                            <>
                                <p className={styles.error} role="alert">
                                    Couldn&apos;t create the link. Try again.
                                </p>
                                <div className={styles.actions}>
                                    <Button variant="bordered" small onClick={retryFailed}>
                                        Try again
                                    </Button>
                                </div>
                            </>
                        )}
                        {limited && (
                            <p className={styles.error} role="alert">
                                {COPY.shareLimit}
                            </p>
                        )}
                        {refused && (
                            <p className={styles.error} role="alert">
                                {refused.reason === 'cards'
                                    ? refusedCardsText(refused, kind === 'conversation')
                                    : refused.reason === 'too_large'
                                      ? COPY.tooLarge
                                      : refused.reason === 'withdrawn'
                                        ? dataWithdrawnText(kind === 'conversation')
                                        : refused.reason === 'empty'
                                          ? COPY.empty
                                          : COPY.refused}
                            </p>
                        )}
                        {withdrawal && (
                            <div className={styles.actions}>
                                <Button
                                    variant="bordered"
                                    small
                                    onClick={() => switchMode('snapshot')}
                                >
                                    Share a snapshot instead
                                </Button>
                            </div>
                        )}
                        {showLink && !withdrawal && !removed && (
                            <CopyBox
                                value={address ? shareUrl(address) : ''}
                                pending={pending && !failed}
                                pendingText={pendingText}
                                onCopied={() => trackCopy('link')}
                            />
                        )}
                        {showEmbed && !withdrawal && !removed && (
                            <>
                                {scope.kind === 'whole' && (
                                    <>
                                        <hr className={styles.rule} />
                                        <h3 className={styles.sectionTitle}>
                                            <Icon name="embed" className={styles.sectionIcon} />
                                            Embed
                                        </h3>
                                        <p className={styles.copyText}>{canvasText.embed}</p>
                                    </>
                                )}
                                <CopyBox
                                    value={
                                        address
                                            ? embedSnippet({
                                                  origin: origin(),
                                                  id: address,
                                                  title: embedTitle,
                                                  fallback:
                                                      fallback ??
                                                      embedPageFallback(
                                                          shownMode,
                                                          `/s/${encodeURIComponent(address)}`,
                                                      ),
                                              })
                                            : ''
                                    }
                                    code
                                    pending={pending && !failed}
                                    pendingText={pendingText}
                                    onCopied={() => trackCopy('embed_code')}
                                />
                                {id && !fallback && !fallbackSettled && (
                                    <p className={styles.note}>Adding the source and links…</p>
                                )}
                            </>
                        )}
                        {/* Always present for an owner, so a screen reader hears the line as it
                            arrives. */}
                        {!guest && (
                            <p
                                ref={statusRef}
                                className={styles.status}
                                role="status"
                                tabIndex={-1}
                            >
                                {removed ? COPY.removed : null}
                            </p>
                        )}
                        {id && !guest && (
                            <>
                                <hr className={styles.rule} />
                                {confirming === key ? (
                                    <RemoveQuestion
                                        key="question"
                                        ref={questionRef}
                                        keepRef={keepRef}
                                        state={removeState}
                                        onKeep={() => {
                                            keptRef.current = true;
                                            setConfirming(null);
                                        }}
                                        onRemove={removeLink}
                                    />
                                ) : (
                                    <Fragment key="actions">
                                        {canSwitch && !switchRefused && (
                                            <p className={styles.copyText}>{COPY.toSnapshot}</p>
                                        )}
                                        {canSwitch &&
                                            (switchRefused || switchState === 'failed') && (
                                                <p className={styles.error} role="alert">
                                                    {switchState === 'blocked'
                                                        ? 'This link stays live because some cards could not be saved in the snapshot.'
                                                        : switchState === 'refused'
                                                          ? 'This link could not be made a snapshot.'
                                                          : "Couldn't switch the link. Try again."}
                                                </p>
                                            )}
                                        <div className={styles.actions}>
                                            {canSwitch && !switchRefused && (
                                                <Button
                                                    variant="bordered"
                                                    small
                                                    onClick={makeSnapshot}
                                                    disabled={switchState === 'busy'}
                                                >
                                                    {switchState === 'busy'
                                                        ? 'Switching…'
                                                        : 'Make this link a snapshot'}
                                                </Button>
                                            )}
                                            <Button
                                                variant="bordered"
                                                small
                                                ref={removeRef}
                                                onClick={askToRemove}
                                                disabled={switchState === 'busy'}
                                            >
                                                Remove link
                                            </Button>
                                        </div>
                                    </Fragment>
                                )}
                            </>
                        )}
                    </>
                )}
                {!guest && (
                    <div hidden={!kind}>
                        <EarlierLinks marks={marks} />
                    </div>
                )}
            </div>
        </Modal>
    );
};

export default ShareModal;
