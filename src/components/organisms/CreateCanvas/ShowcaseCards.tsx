'use client';

import classNames from 'classnames';
import { useEffect, useState } from 'react';

import { type Grid, SCALE } from './grid';
import styles from './ShowcaseCards.module.scss';

import { GRID_CELL } from '@/components/atoms/GridPattern/GridPattern';
import CardBody from '@/components/organisms/Studio/canvas/cards/CardBody';
import type { CardExtras } from '@/components/organisms/Studio/canvas/cards/types';
import {
    type Rect,
    SPAN_DEFAULT,
    tooCloseRects,
} from '@/components/organisms/Studio/canvas/layout';
import cards from '@/content/home/cards.json';
import { useGridCell } from '@/hooks/useGridCell';
import { useIsPhone, useMediaQuery } from '@/hooks/useMediaQuery';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import type { Widget } from '@/lib/chat/widgets';
import { DEFAULT_THEME, deriveTheme, themeVars } from '@/lib/studio/theme';

// Real cards the Studio made (`src/content/home/cards.json`), drawn by the Studio's card components
// on the section's grid. Every beat the oldest fades out and the next fades in somewhere free.
const BEAT_MS = 3400;
const PHONE_BEAT_MS = 7000;
const FADE_MS = 700;
const VISIBLE = 3;
const BLEED = 4;
const BLEED_SMALL = 1;
const SMALL_QUERY = '(max-width: 1023px)';

const NOOP = () => undefined;

const extras = (title: string, view: CardExtras['view']): CardExtras => ({
    pinned: false,
    title,
    view,
    viewChoices: [],
    onPin: NOOP,
    onRemove: NOOP,
    onAsk: NOOP,
    onDownload: null,
    onDownloadImage: null,
    onEdit: NOOP,
    editLabel: '',
    // Set (to nothing) so the chrome shows the attribution line, not the tag.
    onInfo: NOOP,
    onNote: null,
    onRemoveNote: null,
    onView: NOOP,
    onShare: null,
    readOnly: true,
});

const theme = deriveTheme(DEFAULT_THEME, '#f6f6e8');
const widgets = cards as Widget[];

type Tile = Rect & { key: number; card: number; leaving: boolean };

const apart = (a: Rect, b: Rect) =>
    Math.hypot(a.col + a.w / 2 - (b.col + b.w / 2), a.row + a.h / 2 - (b.row + b.h / 2));

// A random spot among the roomier ones, so that cards spread over the sheet, edges and middle bands
// included, without bunching up. Null when nothing fits.
const findSpot = (
    grid: Grid,
    bleed: number,
    span: { w: number; h: number },
    taken: Rect[],
    others: Rect[],
): Rect | null => {
    const free: { rect: Rect; room: number; near: number; inside: boolean }[] = [];

    for (let row = -bleed; row + span.h <= grid.rows + bleed; row += 1) {
        for (let col = -bleed; col + span.w <= grid.cols + bleed; col += 1) {
            // Never flush with an edge of the box, which would read as a frame, so `inside` is
            // always a cell or more from the edge.
            if (
                col === 0 ||
                row === 0 ||
                col + span.w === grid.cols ||
                row + span.h === grid.rows
            ) {
                continue;
            }

            const rect = { col, row, ...span };

            // No shared edge with anything else on the sheet, so that cards read as scattered.
            const aligned = (other: Rect) =>
                rect.row === other.row ||
                rect.row + rect.h === other.row + other.h ||
                rect.col === other.col ||
                rect.col + rect.w === other.col + other.w;

            if (!taken.some((other) => tooCloseRects(rect, other) || aligned(other))) {
                free.push({
                    rect,
                    // Room from the other cards only, since measuring from the copy too would push
                    // everything out to the corners.
                    room: Math.min(...others.map((other) => apart(rect, other))),
                    near: apart(rect, grid.copy),
                    inside:
                        col >= 0 &&
                        row >= 0 &&
                        col + span.w <= grid.cols &&
                        row + span.h <= grid.rows,
                });
            }
        }
    }

    if (free.length === 0) {
        return null;
    }

    const inside = free.filter((spot) => spot.inside);
    const pool = inside.length > 0 && Math.random() < 0.5 ? inside : free;
    // A small card (a stat) may tuck in beside the copy. A big card keeps its distance from the
    // others, within 60% of the best, a band wide enough to reach past the corners. Size is read
    // off the footprints, so it follows a change to `SPAN_DEFAULT`.
    const small = span.w * span.h < SPAN_DEFAULT.chart.w * SPAN_DEFAULT.chart.h;
    const pick = small
        ? (() => {
              const closest = Math.min(...pool.map((spot) => spot.near));

              return pool.filter((spot) => spot.near <= closest * 1.5);
          })()
        : (() => {
              const best = Math.max(...pool.map((spot) => spot.room));

              return pool.filter((spot) => spot.room >= best * 0.6);
          })();

    return pick[Math.floor(Math.random() * pick.length)]!.rect;
};

const ShowcaseCards = ({ grid }: { grid: Grid }) => {
    const reducedMotion = usePrefersReducedMotion();
    const phone = useIsPhone();
    const bleed = useMediaQuery(SMALL_QUERY) ? BLEED_SMALL : BLEED;
    // The card is drawn at the whiteboard's cell, then scaled down as a whole into the section's
    // smaller one.
    const gridCell = useGridCell();
    const cell = gridCell * SCALE;
    // Keys are monotonic, one per placement, so the list is the only state. A card on its way out
    // still counts as taken, so the newcomer never lands where the last one just faded unless
    // nothing else fits.
    const place = (prev: Tile[]): Tile[] => {
        const staying = prev.filter((tile) => !tile.leaving);
        const key = prev.length ? Math.max(...prev.map((tile) => tile.key)) + 1 : 0;
        const card = key % widgets.length;
        const span = SPAN_DEFAULT[widgets[card]!.kind];
        const spot =
            findSpot(grid, bleed, span, [grid.copy, ...prev], prev) ??
            findSpot(grid, bleed, span, [grid.copy, ...staying], staying);

        return spot ? [...staying, { ...spot, key, card, leaving: false }] : staying;
    };

    // Random, so it needs `ssr: false` (`CreateCanvas`): there is no server markup to match.
    const [tiles, setTiles] = useState<Tile[]>(() => {
        let next: Tile[] = [];

        for (let i = 0; i < VISIBLE; i += 1) {
            next = place(next);
        }

        return next;
    });

    useEffect(() => {
        if (reducedMotion) {
            return;
        }

        let fade = 0;
        const beat = window.setInterval(
            () => {
                setTiles((prev) => {
                    const oldest = prev.find((tile) => !tile.leaving);

                    return oldest
                        ? prev.map((tile) => (tile === oldest ? { ...tile, leaving: true } : tile))
                        : prev;
                });

                fade = window.setTimeout(() => {
                    setTiles(place);
                }, FADE_MS);
            },
            phone ? PHONE_BEAT_MS : BEAT_MS,
        );

        return () => {
            window.clearInterval(beat);
            window.clearTimeout(fade);
        };
        // `place` reads `grid`, which is fixed for this mount (CreateCanvas
        // remounts on a size change), so it needs no re-run.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reducedMotion, phone]);

    // Decoration only, but the cards keep their real buttons, so `inert` takes the layer out of the
    // tab order and hit testing. `aria-hidden` covers readers on older browsers.
    return (
        <div className={styles.layer} aria-hidden="true" inert>
            {tiles.map(({ key, col, row, w, h, card, leaving }) => {
                const widget = widgets[card]!;
                const title = widget.kind === 'key_number' ? widget.label : widget.title;
                const view =
                    widget.kind === 'chart'
                        ? widget.chartType === 'line'
                            ? 'chart-line'
                            : 'chart-bar'
                        : widget.kind === 'table'
                          ? 'chart-table'
                          : null;

                return (
                    <div
                        key={key}
                        className={classNames(styles.slot, leaving && styles.slotOut)}
                        data-visual-noise
                        style={{
                            left: col * cell,
                            top: row * cell,
                            width: w * cell,
                            height: h * cell,
                        }}
                    >
                        <div
                            className={styles.card}
                            style={{
                                width: w * gridCell,
                                height: h * gridCell,
                                scale: SCALE,
                                ...(themeVars(theme) as React.CSSProperties),
                            }}
                        >
                            <CardBody
                                widget={widget}
                                view={view}
                                chartSource={widget.kind === 'chart' ? widget : null}
                                scale={gridCell / GRID_CELL}
                                theme={theme}
                                widthCells={w}
                                onFit={NOOP}
                                extras={extras(title, view)}
                            />
                        </div>
                    </div>
                );
            })}
        </div>
    );
};

export default ShowcaseCards;
