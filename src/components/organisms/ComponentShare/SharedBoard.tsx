'use client';

import { type CSSProperties, type ReactNode, useSyncExternalStore } from 'react';

import type { CardView } from '@/components/organisms/Studio/canvas/layout';
import Whiteboard from '@/components/organisms/Studio/canvas/Whiteboard';
import { useIsPhone } from '@/hooks/useMediaQuery';
import type { Widget } from '@/lib/chat/widgets';
import type { PageBoard } from '@/lib/components/pageBoard';
import { DEFAULT_THEME, deriveTheme, themeVars } from '@/lib/studio/theme';

import { aboutId } from './cardIds';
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
    /** The cards with nothing to draw, and what each says in its box. */
    unavailable: Record<string, string>;
};

const NO_PINS: string[] = [];
const NO_TURNS: Record<string, number> = {};

const showAbout = (id: string): void => {
    const about = document.getElementById(aboutId(id));

    about?.scrollIntoView({ block: 'start' });
    about?.focus({ preventScroll: true });
};

/**
 * A page's cards as its author arranged them, on the read-only Studio board the embed of a snapshot
 * draws too, with `about` under it. A card's source line leads to its section there. A narrow screen
 * shows `column`. The server sends the column and the board's empty box, and the stylesheet shows
 * the one the screen takes, so nothing moves when the cards come.
 */
export const SharedBoard = ({
    cards,
    board,
    column,
    about,
}: {
    cards: BoardCards;
    board: PageBoard;
    column: ReactNode;
    about: ReactNode;
}) => {
    const drawn = useSyncExternalStore(
        never,
        () => true,
        () => false,
    );
    const isPhone = useIsPhone();

    return (
        <>
            {(!drawn || isPhone) && <div className={styles.column}>{column}</div>}
            {(!drawn || !isPhone) && (
                <div className={styles.wide}>
                    <div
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
                                onCardInfo={showAbout}
                                readOnly
                                page={{ unavailable: cards.unavailable }}
                            />
                        )}
                    </div>
                    {about}
                </div>
            )}
        </>
    );
};
