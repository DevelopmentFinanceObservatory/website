'use client';

import classNames from 'classnames';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import styles from './EmbedView.module.scss';

import CardBody from '@/components/organisms/Studio/canvas/cards/CardBody';
import type { CardExtras } from '@/components/organisms/Studio/canvas/cards/types';
import { resolveCardView } from '@/components/organisms/Studio/canvas/layout';
import UnavailableCard from '@/components/organisms/Studio/canvas/cards/UnavailableCard';
import { CanvasNote } from '@/components/organisms/Studio/canvas/LiveNote';
import Whiteboard from '@/components/organisms/Studio/canvas/Whiteboard';
import { useLiveCards } from '@/components/organisms/Studio/hooks/useLiveCards';
import CardInfoPanel from '@/components/organisms/Studio/modals/CardInfoPanel';
import { GRID_CELL } from '@/components/atoms/GridPattern/GridPattern';
import { gridCell, useGridCell } from '@/hooks/useGridCell';
import type { SavedConversation } from '@/lib/chat/history';
import type { Widget } from '@/lib/chat/widgets';
import { sharedCardAddress } from '@/lib/studio/cardDownload';
import { cardImageName, downloadCardImage } from '@/lib/studio/cardImage';
import { liveDataThrough } from '@/lib/studio/dataThrough';
import {
    embedContentOf,
    embedHeightMessage,
    embedHeightToSend,
    isEmbedHeightRequest,
    naturalEmbedHeight,
} from '@/lib/studio/embedHeight';
import {
    type EmbedFoot,
    embedFootMessage,
    embedImageResult,
    isEmbedFootAck,
    isEmbedImageRequest,
} from '@/lib/studio/embedHost';
import { logRefusedDescriptions } from '@/lib/studio/infoPanel';
import {
    cardLiveOf,
    embedCardsOf,
    isLiveCanvas,
    isStaleCanvas,
    type LiveCanvas,
    liveNote,
    type SharedView,
} from '@/lib/studio/liveCards';
import { deriveTheme, DEFAULT_THEME, type ThemeDerived, themeVars } from '@/lib/studio/theme';
import { widgetTitle } from '@/lib/studio/widgetTitle';

const noop = () => undefined;

// One object for every render, since the board lays out again when its notes
// or views prop changes identity.
const NO_NOTES: Record<string, string> = {};
const NO_VIEWS: NonNullable<SavedConversation['views']> = {};

/** What the embed of a component says that no share does: its live line (`liveLineOf`), and by card
 *  id why a stale card was not updated (`reasons`), what a card with nothing to draw says in its box, the files More Info
 *  lists, and the cards that stand at the height of their content. */
export type EmbedParts = {
    line: { text: string; stale: boolean } | null;
    reasons: Record<string, string>;
    unavailable: Record<string, string>;
    files: Record<string, ReactNode>;
    fromContent: readonly string[];
};

// The bottom edge of the root's content, read with nothing stretching it to
// the frame. Each child's min-height is lifted (the whiteboard and a text
// card fill the frame otherwise), and with `liftHeight` its height too, for a
// table card, which fills its frame and scrolls the rows it cannot show, and a
// key number, which clips what does not fit. A chart draws to the frame it gets
// and has no height of its own, so its height stays. The styles are put back
// before the browser paints. The root is each child's offset parent. A fixed
// child (the live strip) sits outside the scroll and is left out.
const contentBottom = (root: HTMLElement, liftHeight: boolean): number => {
    let bottom = 0;

    for (const child of root.children) {
        if (!(child instanceof HTMLElement) || getComputedStyle(child).position === 'fixed') {
            continue;
        }

        const { minHeight, height } = child.style;

        child.style.minHeight = '0px';

        if (liftHeight) {
            child.style.height = 'auto';
        }

        // Layout sizes, since a card's entry animation moves and scales its
        // box: its used height, fractional where offsetHeight rounds.
        bottom = Math.max(
            bottom,
            child.offsetTop + (parseFloat(getComputedStyle(child).height) || 0),
        );
        child.style.minHeight = minHeight;
        child.style.height = height;
    }

    return bottom;
};

// Inside a frame, tells the host page the height the content takes
// (lib/studio/embedHeight): when the frame or what it holds changes size, and
// when the host asks. The message carries one number and goes to any origin,
// since any site may frame a share and the height says nothing private.
// `liftHeight` measures a table's rows or a key number's lines and
// `contentMin` is the least height a chart card needs (0 for any other
// content), both from the view drawn (embedContentOf). A change to either measures again and keeps the
// height last posted, so a content that shrinks posts its smaller height.
const useReportHeight = (
    rootRef: React.RefObject<HTMLDivElement | null>,
    liftHeight: boolean,
    contentMin: number,
) => {
    const liftRef = useRef(liftHeight);
    const minRef = useRef(contentMin);
    const rescheduleRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        liftRef.current = liftHeight;
        minRef.current = contentMin;
        rescheduleRef.current?.();
    }, [liftHeight, contentMin]);

    useEffect(() => {
        const root = rootRef.current;

        if (!root || window.parent === window) {
            return undefined;
        }

        let sent: number | null = null;
        const post = (height: number) => {
            sent = height;
            window.parent.postMessage(embedHeightMessage(height), '*');
        };
        const report = () => {
            const height = embedHeightToSend({
                natural: naturalEmbedHeight({
                    contentBottom: contentBottom(root, liftRef.current),
                    boxHeight: parseFloat(getComputedStyle(root).height),
                    viewportHeight: window.innerHeight,
                    contentMin: minRef.current,
                }),
                viewportHeight: window.innerHeight,
                sent,
            });

            // The measure's own style writes are not changes to measure.
            changed.takeRecords();

            if (height !== null) {
                post(height);
            }
        };
        // A host that mounts after the embed has posted asks again.
        const onRequest = (event: MessageEvent) => {
            if (event.source !== window.parent || !isEmbedHeightRequest(event.data)) {
                return;
            }

            if (sent === null) {
                report();
            } else {
                post(sent);
            }
        };
        // One measure a frame, after whatever changed has laid out.
        let frame = 0;
        const schedule = () => {
            frame ||= requestAnimationFrame(() => {
                frame = 0;
                report();
            });
        };
        const resized = new ResizeObserver(schedule);

        rescheduleRef.current = schedule;
        const observeAll = () => {
            resized.disconnect();
            resized.observe(root);

            for (const child of root.children) {
                resized.observe(child);
            }
        };
        // The card or the sheet can mount after the frame does. A child held
        // at the frame's height by its min-height keeps its box when its
        // content shrinks, so an inline style change on a root child (the
        // whiteboard's height) also measures. Style changes deeper down, such
        // as chart tooltips and animations, cannot move a root child's bottom
        // and are ignored.
        const changed = new MutationObserver((records) => {
            const relevant = records.filter(
                (record) =>
                    record.type === 'childList' ||
                    (record.target instanceof Element && record.target.parentElement === root),
            );

            if (relevant.length === 0) {
                return;
            }

            if (relevant.some((record) => record.type === 'childList' && record.target === root)) {
                observeAll();
            }

            schedule();
        });

        observeAll();

        // Text wraps anew when its face loads, inside a card whose box keeps
        // the frame's height.
        let mounted = true;

        void document.fonts.ready.then(() => mounted && schedule());
        changed.observe(root, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['style'],
        });
        window.addEventListener('message', onRequest);

        return () => {
            mounted = false;
            rescheduleRef.current = null;
            resized.disconnect();
            changed.disconnect();
            cancelAnimationFrame(frame);
            window.removeEventListener('message', onRequest);
        };
    }, [rootRef]);
};

// Sets `--note-strip` on the root to the live strip's height in CSS pixels:
// one line on a wide frame and more where the line wraps. The root gives up
// that height at its foot, so the strip covers no card and the height the
// embed reports holds the strip. The first measure runs before paint and a
// ResizeObserver follows the strip after. The property is written on the
// element directly, outside the `style` React manages, so it costs no render.
const useNoteStripReserve = (
    rootRef: React.RefObject<HTMLDivElement | null>,
    noted: boolean,
): void => {
    useLayoutEffect(() => {
        const root = rootRef.current;
        const strip = noted ? root?.querySelector('[data-live-note]') : null;

        if (!root || !strip) {
            return undefined;
        }

        const reserve = (height: number) => root.style.setProperty('--note-strip', `${height}px`);
        const measured = new ResizeObserver(([entry]) => {
            if (entry) {
                reserve(
                    entry.borderBoxSize?.[0]?.blockSize ??
                        entry.target.getBoundingClientRect().height,
                );
            }
        });

        reserve(strip.getBoundingClientRect().height);
        measured.observe(strip);

        return () => {
            measured.disconnect();
            root.style.removeProperty('--note-strip');
        };
    }, [rootRef, noted]);
};

// On a page of the site that draws the embed's foot (lib/studio/embedHost),
// the handshake that hands the foot over. The embed tells the page the foot
// whenever the foot changes and when the page asks for the height, and
// returns true once the page acknowledges it, so the embed hides its strip.
// The strip stays laid out once hidden (`.measured`), so its height is
// measured before the first foot and a ResizeObserver follows it as the line
// changes or the frame's width does, each change sending the foot again with
// the height the current line takes. A page that is not framed observes
// nothing.
// The embed writes the card's PNG when the page asks for the picture. The
// card is the root's one `article`. Messages go to, and come only from, a
// parent on the site's own origin, so any other framer gets no foot and the
// strip stays.
const useHostFoot = ({
    enabled,
    rootRef,
    foot,
    title,
}: {
    enabled: boolean;
    rootRef: React.RefObject<HTMLDivElement | null>;
    foot: Omit<EmbedFoot, 'strip'>;
    title: string;
}): boolean => {
    const { note, stale, image, revision } = foot;
    const [drawn, setDrawn] = useState(false);

    useEffect(() => {
        if (!enabled || window.parent === window) {
            return undefined;
        }

        const origin = window.location.origin;
        const post = (message: unknown) => window.parent.postMessage(message, origin);
        const strip = note ? rootRef.current?.querySelector('[data-live-note]') : null;
        // Measured before the first foot goes out, so the page never sizes
        // the frame for a strip of 0.
        let stripHeight = strip?.getBoundingClientRect().height ?? 0;
        const postFoot = () =>
            post(embedFootMessage({ note, stale, strip: stripHeight, image, revision }));
        // Follows the strip as its line wraps or the frame's width changes.
        const measured = new ResizeObserver(() => {
            const height = strip?.getBoundingClientRect().height ?? 0;

            if (height !== stripHeight) {
                stripHeight = height;
                postFoot();
            }
        });
        const photograph = async () => {
            const node = rootRef.current?.querySelector('article');

            if (!image || !node) {
                return false;
            }

            try {
                await downloadCardImage(node, cardImageName(title));

                return true;
            } catch (error) {
                console.error('embed: the card image could not be written', error);

                return false;
            }
        };
        const onMessage = (event: MessageEvent) => {
            if (event.source !== window.parent || event.origin !== origin) {
                return;
            }

            if (isEmbedFootAck(event.data)) {
                setDrawn(true);
            } else if (isEmbedHeightRequest(event.data)) {
                postFoot();
            } else if (isEmbedImageRequest(event.data)) {
                void photograph().then((ok) => post(embedImageResult(ok)));
            }
        };

        window.addEventListener('message', onMessage);
        postFoot();

        if (strip) {
            measured.observe(strip);
        }

        return () => {
            measured.disconnect();
            window.removeEventListener('message', onMessage);
        };
    }, [enabled, rootRef, note, stale, image, revision, title]);

    return enabled && drawn;
};

// The root's width in CSS pixels, 0 until it has laid out.
const useWidth = (rootRef: React.RefObject<HTMLDivElement | null>): number => {
    const [width, setWidth] = useState(0);

    useEffect(() => {
        const root = rootRef.current;

        if (!root) {
            return undefined;
        }

        const observer = new ResizeObserver(([entry]) => {
            if (entry) {
                setWidth(entry.contentRect.width);
            }
        });

        observer.observe(root);

        return () => observer.disconnect();
    }, [rootRef]);

    return width;
};

// A one-card share: the card alone, filling the iframe. Read-only — no pin,
// no menu; the legend, tooltips and the source line still work.
//
// A chart card measures its fit at the frame's width (`frameWidth`), so its
// least height there, its chrome and its flattest plot (ChartCard's
// `flex.min`), reaches `onContentMin` in CSS pixels. Its form, sparkline or
// readable, follows its saved width as before.
const SingleCard = ({
    widget,
    saved,
    theme,
    onCardInfo,
    live,
    staleLine,
    frameWidth,
    onContentMin,
}: {
    widget: Widget;
    saved: SavedConversation;
    theme: ThemeDerived;
    onCardInfo: (id: string) => void;
    live: LiveCanvas | undefined;
    staleLine: string | undefined;
    frameWidth: number;
    onContentMin: (height: number) => void;
}) => {
    // Chart.js px ride the same fluid factor as on the whiteboard.
    const cell = useGridCell();
    const scale = cell / GRID_CELL;
    const isText = widget.kind === 'text';
    const { view, choices, chartSource } = resolveCardView(widget, saved.views?.[widget.id]);
    const savedWidth = saved.layout?.[widget.id]?.w ?? 0;
    const chart =
        embedContentOf({ kind: widget.kind, view }) === 'chart' &&
        chartSource !== null &&
        frameWidth > 0;
    const extras: CardExtras = {
        pinned: saved.pinnedIds.includes(widget.id),
        title: saved.titles?.[widget.id] ?? widgetTitle(widget),
        view,
        viewChoices: choices,
        onPin: noop,
        onRemove: noop,
        onAsk: noop,
        onInfo: isText ? null : () => onCardInfo(widget.id),
        onDownload: null,
        onDownloadImage: null,
        onEdit: noop,
        editLabel: isText ? 'Edit Card' : 'Edit Title',
        note: isText ? undefined : saved.notes?.[widget.id],
        onNote: null,
        onRemoveNote: null,
        onView: noop,
        onShare: null,
        readOnly: true,
        live: cardLiveOf(live, widget.id),
        staleLine,
    };

    return (
        <CardBody
            widget={widget}
            view={view}
            chartSource={chartSource}
            scale={scale}
            theme={theme}
            // A text card's fit-to-content only sizes a whiteboard slot;
            // here the card grows by CSS and the frame scrolls (.singleText).
            widthCells={chart ? frameWidth / cell : savedWidth}
            ownWidth={chart ? savedWidth : undefined}
            onFit={chart ? (report) => onContentMin(report.flex.min * gridCell()) : noop}
            ratio={saved.ratios?.[widget.id]}
            pitch={saved.pitches?.[widget.id]}
            shown={saved.shownRows?.[widget.id]}
            extras={extras}
        />
    );
};

/**
 * The embeddable view (/embed/<id>), in the theme it was shared with. A card
 * share is that one card filling the frame; a canvas or conversation share
 * is the whiteboard alone, read-only, with the cards its canvas shows
 * (`embedCardsOf`) laid out as saved (panning and card
 * tooltips work; nothing can be changed). Either way a card's
 * source line opens its More Info panel. A live share's data cards arrive
 * drawn by the server, each with the card and frame it was drawn from
 * (`SharedView.served`), and a card the server did not draw in time arrives
 * held and is filled here from the refresh route (see useLiveCards). A
 * card's More Info download names the card and frame it was drawn from,
 * the server's or the fill's. In a Library artifact's frame, a card whose
 * pinned frame the slot no longer serves says so and asks for a reload. The
 * frame says once that its data is live and when its text was written,
 * on a strip under the sheet or the one card. Once every data card has
 * filled and named a period, the strip names it too: the one period they
 * share, or the earliest and latest for a canvas whose cards differ
 * (`liveDataThrough`). Until then, and when a card names none or fails, it
 * reads "Live data". A card from a `stale` slot turns the line to "Data
 * through 2023 · may not be the latest" (`liveNote`).
 *
 * With `footHost` the embed offers its foot to the page framing it, and
 * leaves out the strip once a page of the site answers that it draws the
 * line itself, beside Download image for a one-card share (useHostFoot).
 * The foot names `revision`, the revision of the share record the view was
 * read from, when a card shows as moved on, so the page reloads at it.
 *
 * `component` holds the parts only a component has. Where every card it draws is stale for
 * one reason, the strip gives the reason, and otherwise each such card gives its own.
 */
const EmbedView = ({
    shared,
    footHost = false,
    revision = null,
    component,
}: {
    shared: SharedView;
    footHost?: boolean;
    revision?: number | null;
    component?: EmbedParts;
}) => {
    const { kind, saved } = shared;

    useEffect(() => {
        logRefusedDescriptions(saved.widgets);
    }, [saved]);

    const theme = deriveTheme(saved.theme ?? DEFAULT_THEME);
    const flyToCardRef = useRef<((id: string) => void) | null>(null);
    const [infoCardId, setInfoCardId] = useState<string | null>(null);
    const { widgets, live } = useLiveCards(shared, embedCardsOf(shared));
    const turns = useMemo(
        () => Object.fromEntries(saved.widgets.map((widget) => [widget.id, widget.turn])),
        [saved],
    );
    const rootRef = useRef<HTMLDivElement>(null);
    const infoWidget = widgets.find((widget) => widget.id === infoCardId) ?? null;
    // The card whose panel was last opened. On a canvas the card is drawn
    // over the dim while its panel is open and back on the board after, so
    // the source line that opened the panel is a new element by then.
    const lastInfoIdRef = useRef<string | null>(null);
    const openInfo = (id: string) => {
        lastInfoIdRef.current = id;
        setInfoCardId(id);
    };
    // A one-card share draws its card with no `data-card-id`, so the root's
    // one source line stands in.
    const sourceLineOf = () => {
        const id = lastInfoIdRef.current;
        const root = rootRef.current;

        if (!id || !root) {
            return null;
        }

        const lines = root.querySelectorAll<HTMLElement>('button[title="More Info"]');

        return (
            root.querySelector<HTMLElement>(
                `[data-card-id="${CSS.escape(id)}"] button[title="More Info"]`,
            ) ?? (lines.length === 1 ? lines[0] : null)
        );
    };
    const single = kind === 'card' ? widgets[0] : undefined;
    const canvasLine = isLiveCanvas(live)
        ? { text: liveNote(live, liveDataThrough(widgets, live)), stale: isStaleCanvas(live) }
        : null;
    const line = component ? component.line : canvasLine;
    const reasons = component?.reasons;
    const drawnReasons = new Set(
        shared.drawn.filter((id) => shared.served[id]).map((id) => reasons?.[id]),
    );
    // The reason every data card drawn shares, which the strip gives for them all.
    const [reason] = drawnReasons.size === 1 ? drawnReasons : [];
    const staleLines = reason ? undefined : reasons;
    const note = line && (reason ?? line.text);
    const stale = line?.stale ?? false;
    const unavailable = component?.unavailable;
    const singleState = single && cardLiveOf(live, single.id)?.state;

    const width = useWidth(rootRef);
    const [contentMin, setContentMin] = useState(0);
    const content = single
        ? embedContentOf({
              kind: single.kind,
              view: resolveCardView(single, saved.views?.[single.id]).view,
          })
        : 'other';

    useReportHeight(
        rootRef,
        content === 'table' || content === 'key_number',
        content === 'chart' ? contentMin : 0,
    );

    const hostDraws = useHostFoot({
        enabled: footHost,
        rootRef,
        foot: {
            note,
            stale,
            // A live card is photographed once it has stopped loading, its
            // error face included.
            image: single !== undefined && singleState?.status !== 'loading',
            revision: shared.lost.length ? revision : null,
        },
        title: single ? (saved.titles?.[single.id] ?? widgetTitle(single)) : '',
    });
    const strip = line !== null && !hostDraws;

    useNoteStripReserve(rootRef, strip);

    return (
        <div
            ref={rootRef}
            className={classNames(
                kind === 'card' ? styles.single : styles.sheet,
                kind === 'card' && single?.kind === 'text' && styles.singleText,
                strip && styles.live,
            )}
            style={themeVars(theme) as React.CSSProperties}
        >
            {kind === 'card' ? (
                single &&
                (unavailable?.[single.id] ? (
                    <UnavailableCard
                        title={saved.titles?.[single.id] ?? ''}
                        message={unavailable[single.id]}
                    />
                ) : (
                    <SingleCard
                        widget={single}
                        saved={saved}
                        theme={theme}
                        onCardInfo={openInfo}
                        live={live}
                        staleLine={staleLines?.[single.id]}
                        frameWidth={width}
                        onContentMin={setContentMin}
                    />
                ))
            ) : (
                <Whiteboard
                    widgets={widgets}
                    pinnedIds={saved.pinnedIds}
                    onTogglePin={noop}
                    onRemove={noop}
                    onAskFollowUp={noop}
                    onEditText={noop}
                    onEditTitle={noop}
                    titles={saved.titles ?? {}}
                    notes={saved.notes ?? NO_NOTES}
                    onEditNote={noop}
                    onRemoveNote={noop}
                    initialLayout={saved.layout}
                    initialOrder={saved.order}
                    initialPads={saved.pads}
                    initialMine={saved.mine}
                    turns={turns}
                    flyToCardRef={flyToCardRef}
                    theme={theme}
                    views={saved.views ?? NO_VIEWS}
                    onViewChange={noop}
                    ratios={saved.ratios ?? {}}
                    onRatioChange={noop}
                    pitches={saved.pitches}
                    shownRows={saved.shownRows}
                    onCardInfo={openInfo}
                    focusedId={infoCardId}
                    readOnly
                    live={live}
                    unavailable={unavailable}
                    staleLines={staleLines}
                    fromContent={component?.fromContent}
                />
            )}

            {note && (
                <CanvasNote
                    stale={stale}
                    className={classNames(styles.noteStrip, hostDraws && styles.measured)}
                >
                    {note}
                </CanvasNote>
            )}

            <CardInfoPanel
                info={infoWidget?.info ?? null}
                widget={infoWidget}
                open={infoCardId !== null}
                autoFocus
                returnFocus={sourceLineOf}
                onOpenChange={(next) => !next && setInfoCardId(null)}
                shared={infoWidget && sharedCardAddress(shared, infoWidget.id, live)}
                live={live}
                staleLine={infoCardId === null ? undefined : reasons?.[infoCardId]}
                files={infoCardId === null ? undefined : component?.files[infoCardId]}
                snapshot={
                    shared.live
                        ? undefined
                        : {
                              citeAs: shared.citeAs,
                              servedAt: infoWidget ? shared.servedAt[infoWidget.id] : undefined,
                          }
                }
            />
        </div>
    );
};

export default EmbedView;
