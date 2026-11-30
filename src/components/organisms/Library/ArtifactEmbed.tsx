'use client';

import { useEffect, useId, useRef, useState } from 'react';

import styles from './ArtifactEmbed.module.scss';
import EmbedFrame from './EmbedFrame';

import Button from '@/components/atoms/Button/Button';
import { CardDataDownload } from '@/components/organisms/CardDataDownload/CardDataDownload';
import CodeBox from '@/components/molecules/CodeBox/CodeBox';
import { useEmbedFallback } from '@/hooks/useEmbedFallback';
import type { SlotPin } from '@/lib/chat/apisShares';
import type { CardDownload } from '@/lib/share/cardDisclosure';
import {
    type EmbedFoot,
    embedFootAck,
    embedImageRequest,
    hostEmbedPath,
    readEmbedFoot,
    readEmbedImageResult,
    withShareRevision,
} from '@/lib/studio/embedHost';
import { clampEmbedHeight } from '@/lib/studio/embedHeight';
import { type EmbedFallback, embedSnippet } from '@/lib/studio/embedSnippet';

type ImageState = 'idle' | 'writing' | 'written' | 'failed';

// How long the embed has to write the picture before Download image reports
// it failed, and how long the line saying it was written stays.
const IMAGE_TIMEOUT_MS = 20_000;
const WRITTEN_NOTICE_MS = 4_000;

// The frame's inner height, which the embed code gives the frame on another
// page while the embed has posted no height of its own. Zero until the frame
// has laid out.
const useFrameHeight = (frameRef: React.RefObject<HTMLIFrameElement | null>) => {
    const [height, setHeight] = useState(0);

    useEffect(() => {
        const frame = frameRef.current;

        if (!frame) {
            return undefined;
        }

        const observer = new ResizeObserver(() => setHeight(frame.clientHeight));

        observer.observe(frame);

        return () => observer.disconnect();
    }, [frameRef]);

    return height;
};

/**
 * A chart, table, key number or canvas artifact, drawn by its share's embed
 * with a bar under it. `pins` names the frame the page served for each live
 * card, which the embed draws, so the chart shows the values the page's
 * table and download hold (lib/studio/embedHost). The bar says how recent a live artifact's data is,
 * the line the embed draws at its own foot on any other page. The embed
 * hides that line once this page answers its foot (lib/studio/embedHost).
 * A foot that names a share revision, after the embed found a card moved
 * on, puts that revision in this page's address, so a reload pins the
 * current cards.
 * `download`, a single card's data download, comes first in the bar, then
 * Download image, which writes a card's PNG as Studio's card download does.
 * A canvas has no one card to download or photograph and offers neither;
 * each card's data section carries its download. Embed shows the code
 * that puts the share on another page, at its content's natural height plus
 * the embed's live strip, followed by `fallback`: the text and links a host
 * page keeps in its own HTML (lib/library/embedCode). While `fallback` is
 * not `complete`, opening Embed asks `fallbackPath` for the full text, shows
 * the code with `fallback` meanwhile, and swaps in a complete answer. A
 * failed or incomplete answer is asked again on the next opening.
 */
const ArtifactEmbed = ({
    shareId,
    title,
    canvas,
    pins,
    download,
    fallback,
    fallbackPath,
    className,
}: {
    shareId: string;
    title: string;
    canvas: boolean;
    pins: Record<string, SlotPin>;
    download: {
        data: CardDownload;
        href: string;
        name: string;
    } | null;
    fallback: EmbedFallback;
    fallbackPath: string;
    className: string;
}) => {
    const frameRef = useRef<HTMLIFrameElement>(null);
    const [foot, setFoot] = useState<EmbedFoot | null>(null);
    const [image, setImage] = useState<ImageState>('idle');
    const [embedOpen, setEmbedOpen] = useState(false);
    const [origin, setOrigin] = useState('');
    const [contentHeight, setContentHeight] = useState<number | null>(null);
    const frameHeight = useFrameHeight(frameRef);
    const embedId = useId();
    const asked = useEmbedFallback(fallback.complete ? null : fallbackPath, embedOpen);
    // An answer replaces the page's text only when it is complete, so the
    // code never loses the page link to a failed read.
    const shownFallback = asked.fallback?.complete ? asked.fallback : fallback;

    useEffect(() => {
        if (image !== 'writing' && image !== 'written') {
            return undefined;
        }

        const timer = window.setTimeout(
            () => setImage(image === 'writing' ? 'failed' : 'idle'),
            image === 'writing' ? IMAGE_TIMEOUT_MS : WRITTEN_NOTICE_MS,
        );

        return () => window.clearTimeout(timer);
    }, [image]);

    const onMessage = (data: unknown) => {
        const next = readEmbedFoot(data);

        if (next) {
            setFoot(next);
            frameRef.current?.contentWindow?.postMessage(embedFootAck(), window.location.origin);

            // A card the embed found moved on asks for a reload, which reads
            // the share's record afresh when the page's entry is older.
            if (next.revision !== null) {
                window.history.replaceState(
                    window.history.state,
                    '',
                    withShareRevision(window.location.href, next.revision),
                );
            }

            return;
        }

        const written = readEmbedImageResult(data);

        if (written !== null) {
            setImage(written ? 'written' : 'failed');
        }
    };

    const downloadImage = () => {
        setImage('writing');
        frameRef.current?.contentWindow?.postMessage(embedImageRequest(), window.location.origin);
    };

    const toggleEmbed = () => {
        setOrigin(window.location.origin);
        setEmbedOpen((open) => !open);
    };

    // The embed's own height is held to the range a host frame takes, as
    // EmbedFrame holds it on this page, so a long table gives a frame that
    // scrolls.
    const snippetHeight = clampEmbedHeight(contentHeight ?? frameHeight) + (foot?.strip ?? 0);

    return (
        <>
            <EmbedFrame
                className={className}
                src={hostEmbedPath(shareId, pins)}
                title={title}
                frameRef={frameRef}
                onHeight={setContentHeight}
                onMessage={onMessage}
                onLoad={() => setImage('idle')}
            />
            <div className={styles.bar}>
                <p className={styles.note}>
                    {foot?.note && (
                        <>
                            <span className={styles.dot} aria-hidden="true" />
                            {foot.note}
                        </>
                    )}
                </p>
                <div className={styles.actions}>
                    {download && (
                        <CardDataDownload
                            download={download.data}
                            href={download.href}
                            name={download.name}
                            source="library"
                            bordered
                            buttonClassName={styles.action}
                        />
                    )}
                    {!canvas && (
                        <Button
                            variant="bordered"
                            small
                            icon="download"
                            className={styles.action}
                            disabled={foot?.image !== true || image === 'writing'}
                            onClick={downloadImage}
                        >
                            {image === 'writing' ? 'Writing image' : 'Download image'}
                        </Button>
                    )}
                    <Button
                        variant="bordered"
                        small
                        icon="embed"
                        className={styles.action}
                        aria-expanded={embedOpen}
                        aria-controls={embedId}
                        onClick={toggleEmbed}
                    >
                        Embed
                    </Button>
                </div>
            </div>
            <p className={styles.status} role="status">
                {image === 'failed' && 'The image could not be written. Try again.'}
                {image === 'written' && 'Image downloaded.'}
            </p>
            <div id={embedId} className={styles.embed} hidden={!embedOpen}>
                <p className={styles.embedText}>
                    Paste this code into any page to show the {canvas ? 'canvas' : 'card'} there,
                    read-only.
                </p>
                {embedOpen && (
                    <CodeBox
                        value={embedSnippet({
                            origin,
                            id: shareId,
                            title,
                            fallback: shownFallback,
                            height: snippetHeight,
                        })}
                    />
                )}
                {embedOpen && asked.asking && (
                    <p className={styles.embedText}>Adding the source and links…</p>
                )}
            </div>
        </>
    );
};

export default ArtifactEmbed;
