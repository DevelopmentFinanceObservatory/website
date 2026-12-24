'use client';

import { type CSSProperties, type ReactNode, useRef, useState, useSyncExternalStore } from 'react';

import type { CardView } from '@/components/organisms/Studio/canvas/layout';
import Whiteboard from '@/components/organisms/Studio/canvas/Whiteboard';
import CardInfoPanel from '@/components/organisms/Studio/modals/CardInfoPanel';
import { useIsPhone } from '@/hooks/useMediaQuery';
import type { Widget } from '@/lib/chat/widgets';
import type { PageBoard } from '@/lib/components/pageBoard';
import { DEFAULT_THEME, deriveTheme, themeVars } from '@/lib/studio/theme';

import styles from './ComponentShare.module.scss';

const theme = deriveTheme(DEFAULT_THEME);
const noop = () => undefined;
const never = () => noop;

/** What the board draws of a page's cards, by the ids of `widgets`. */
export type BoardCards = {
    widgets: Widget[];
    titles: Record<string, string>;
    notes: Record<string, string>;
    views: Record<string, CardView>;
    /** What each card whose data may not be the latest says of it, on its face and in More Info. */
    staleLines: Record<string, string>;
    /** The cards with nothing to draw, and what each says in its box. */
    unavailable: Record<string, string>;
};

const NO_PINS: string[] = [];
const NO_TURNS: Record<string, number> = {};

/**
 * A page's cards as its author arranged them, on the read-only Studio board the embed of a snapshot
 * draws too, with `data` under it. A card's source line and its warnings open its More Info beside
 * it, as in Studio, which lists every warning and source in full. A narrow screen shows `column`.
 * The server sends the column and the board's empty box, and the stylesheet shows the one the
 * screen takes, so nothing moves when the cards come.
 */
export const SharedBoard = ({
    cards,
    board,
    staleAbove,
    column,
    data,
}: {
    cards: BoardCards;
    board: PageBoard;
    /** Whether a line above says it for every card, so that none says it on its face. */
    staleAbove: boolean;
    column: ReactNode;
    data: ReactNode;
}) => {
    const drawn = useSyncExternalStore(
        never,
        () => true,
        () => false,
    );
    const isPhone = useIsPhone();
    const [infoId, setInfoId] = useState<string | null>(null);
    const boardRef = useRef<HTMLDivElement>(null);
    // The card whose panel was last opened. It is drawn over the dim while the panel is open, so
    // the control that opened it is a new element after.
    const lastInfoId = useRef<string | null>(null);
    const openInfo = (id: string) => {
        lastInfoId.current = id;
        setInfoId(id);
    };

    return (
        <>
            {(!drawn || isPhone) && <div className={styles.column}>{column}</div>}
            {(!drawn || !isPhone) && (
                <div className={styles.wide}>
                    <div
                        ref={boardRef}
                        className={styles.board}
                        style={{ '--rows': board.rows, ...themeVars(theme) } as CSSProperties}
                    >
                        {drawn && (
                            <Whiteboard
                                widgets={cards.widgets}
                                pinnedIds={NO_PINS}
                                onTogglePin={noop}
                                onRemove={noop}
                                onAskFollowUp={noop}
                                onEditText={noop}
                                onEditTitle={noop}
                                titles={cards.titles}
                                notes={cards.notes}
                                onEditNote={noop}
                                onRemoveNote={noop}
                                initialLayout={board.initialLayout}
                                initialOrder={board.initialOrder}
                                initialPads={board.initialPads}
                                initialMine={board.initialMine}
                                turns={NO_TURNS}
                                theme={theme}
                                views={cards.views}
                                onViewChange={noop}
                                ratios={board.ratios}
                                onRatioChange={noop}
                                pitches={board.pitches}
                                shownRows={board.shownRows}
                                onCardInfo={openInfo}
                                focusedId={infoId}
                                readOnly
                                page={{
                                    unavailable: cards.unavailable,
                                    staleLines: staleAbove ? {} : cards.staleLines,
                                    fromContent: board.fromContent,
                                }}
                            />
                        )}
                    </div>
                    <CardInfoPanel
                        info={cards.widgets.find(({ id }) => id === infoId)?.info ?? null}
                        // Its files are in `data`.
                        widget={null}
                        open={infoId !== null}
                        staleLine={infoId === null ? undefined : cards.staleLines[infoId]}
                        autoFocus
                        returnFocus={() =>
                            boardRef.current?.querySelector<HTMLElement>(
                                `[data-card-id="${lastInfoId.current}"] button[title="More Info"]`,
                            )
                        }
                        onOpenChange={(next) => !next && setInfoId(null)}
                    />
                    {data}
                </div>
            )}
        </>
    );
};
