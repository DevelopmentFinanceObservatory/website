'use client';

import classNames from 'classnames';
import { type MutableRefObject, useEffect, useRef, useState } from 'react';

import type { BoardActions } from '../canvas/Whiteboard';
import type { ChatTab } from './ChatPanel';
import MoreMenu, { type MoreMenuItem } from './MoreMenu';
import styles from './WorkspaceToolbar.module.scss';

import Icon from '@/components/atoms/Icon/Icon';
import HoverPopup from '@/components/molecules/HoverPopup/HoverPopup';
import SegmentedTabs, {
    type SegmentedTab,
} from '@/components/molecules/SegmentedTabs/SegmentedTabs';

// The title on one line, ending in an ellipsis where the row runs out of room.
// A cut title opens whole in the house popup; one that fits stays plain text,
// so it adds no control to the tab order.
const TitleText = ({ title }: { title: string }) => {
    const slot = useRef<HTMLSpanElement>(null);
    const [cut, setCut] = useState(false);

    useEffect(() => {
        const element = slot.current;

        if (!element) {
            return;
        }

        // The text element is the slot's only child, a span or the popup's button.
        const measure = () => {
            const text = element.firstElementChild;

            setCut(!!text && text.scrollWidth > text.clientWidth);
        };

        measure();

        const observer = new ResizeObserver(measure);

        observer.observe(element);

        return () => observer.disconnect();
    }, [title]);

    return (
        <span ref={slot} className={styles.titleSlot}>
            {cut ? (
                <HoverPopup
                    label={title}
                    triggerClassName={styles.titleText}
                    contentClassName={styles.titleMenu}
                    trigger={title}
                >
                    {title}
                </HoverPopup>
            ) : (
                <span className={styles.titleText}>{title}</span>
            )}
        </span>
    );
};

// The Tidy button's three faces. Each label holds the button for a while
// after a press: Undo for UNDO_MS, while the board keeps its undo snapshot,
// and Already tidy for TIDIED_MS.
const TIDY_LABELS = {
    tidy: 'Tidy canvas',
    undo: 'Undo',
    tidied: 'Already tidy',
} as const;
const UNDO_MS = 6000;
const TIDIED_MS = 2000;

type TidyFace = keyof typeof TIDY_LABELS;

export type TidyButton = {
    face: TidyFace;
    // The polite live region's line after the last press.
    message: string;
    // `canUndo` is true while the board holds the snapshot an Undo restores.
    press: (canUndo: boolean) => void;
    // Called after Gather in the chat changes the board, so the button and
    // that group's menu offer its Undo.
    gathered: (ids: string[]) => void;
    // Whether the Undo restores the board from before the gather of `ids`.
    undoesGather: (ids: string[], canUndo: boolean) => boolean;
    // The group menu's Undo, which leaves the button on its Tidy face too.
    undo: () => void;
};

const groupKey = (ids: string[]) => ids.join('\n');

/**
 * The state of the Tidy canvas button. Studio holds it, so Gather in the
 * chat can put the button into its Undo face.
 */
export const useTidyButton = (actionsRef: MutableRefObject<BoardActions | null>): TidyButton => {
    const [face, setFace] = useState<TidyFace>('tidy');
    const [message, setMessage] = useState('');
    const [undoes, setUndoes] = useState<'tidy' | 'gather'>('tidy');
    // The card group the last gather pulled together.
    const [gatheredKey, setGatheredKey] = useState<string | null>(null);
    const timer = useRef(0);

    useEffect(() => () => window.clearTimeout(timer.current), []);

    const hold = (next: TidyFace, ms: number) => {
        window.clearTimeout(timer.current);
        setFace(next);
        timer.current = window.setTimeout(() => setFace('tidy'), ms);
    };

    const undo = () => {
        const actions = actionsRef.current;

        if (!actions || face !== 'undo') {
            return;
        }

        window.clearTimeout(timer.current);
        setFace('tidy');

        if (actions.undo() === 'changed') {
            setMessage(undoes === 'gather' ? 'Gather undone' : 'Tidy undone');
        }
    };

    const press = (canUndo: boolean) => {
        const actions = actionsRef.current;

        if (!actions || face === 'tidied') {
            return;
        }

        if (face === 'undo' && canUndo) {
            undo();

            return;
        }

        if (actions.tidy() === 'changed') {
            setUndoes('tidy');
            hold('undo', UNDO_MS);
            setMessage('Canvas tidied');
        } else {
            hold('tidied', TIDIED_MS);
            setMessage('Canvas already tidy');
        }
    };

    const gathered = (ids: string[]) => {
        setUndoes('gather');
        setGatheredKey(groupKey(ids));
        hold('undo', UNDO_MS);
        setMessage('Cards gathered');
    };

    const undoesGather = (ids: string[], canUndo: boolean) =>
        canUndo && face === 'undo' && undoes === 'gather' && gatheredKey === groupKey(ids);

    return { face, message, press, gathered, undoesGather, undo };
};

const CHAT_TABS = [
    { id: 'chat', label: 'Chat' },
    { id: 'activity', label: 'Activity' },
] as const;

// The phone's one pill: the chat views and the canvas as siblings.
const PHONE_TABS = [
    { id: 'chat', label: 'Chat' },
    { id: 'activity', label: 'Activity' },
    { id: 'canvas', label: 'Canvas' },
] as const;

type WorkspaceToolbarProps = {
    chatTab: ChatTab;
    onChatTab: (tab: ChatTab) => void;
    chatCollapsed: boolean;
    onChatCollapsed: (collapsed: boolean) => void;
    // The card-type filter pills (only when there's something to filter).
    cardTabs: readonly SegmentedTab[] | null;
    cardsTab: string;
    onCardsTab: (id: string) => void;
    // A canvas/card share: no chat behind the toggle — the whole control
    // goes; a read-only sheet can't rename either.
    solo: boolean;
    readOnly: boolean;
    // The conversation's title, over the canvas (desktop/tablet); the pencil
    // opens the rename dialog.
    title: string;
    onEditTitle: () => void;
    // Phone: one Chat / Activity / Canvas pill and the header's actions
    // (New Chat, Customize, Share) tucked behind a ⋮ menu.
    phone: boolean;
    onNewChat: () => void;
    onCustomize: () => void;
    // Absent on a read-only share.
    onShare?: () => void;
    // A live share's caption (see LiveNote), placed after the title or alone
    // in the phone's tools row, which a canvas or card share leaves empty.
    note?: React.ReactNode;
    // Tidy canvas, absent on a read-only page and with fewer than two cards.
    // A phone shows no Tidy, since every row wraps to one card per line there
    // and a tidy would split each side-by-side pair of the saved board.
    tidy?: TidyButton;
    // True while the board holds the snapshot the button's Undo restores. The
    // reader moving a card, or a card arriving, drops it.
    canUndo: boolean;
};

// A quiet text button beside the filter pills. Every label sits in one grid
// cell, so the button keeps the width of the longest and the pills stay put.
const TidyControl = ({ tidy, canUndo }: { tidy: TidyButton; canUndo: boolean }) => {
    const shown = tidy.face === 'undo' && !canUndo ? 'tidy' : tidy.face;

    return (
        <>
            <button
                type="button"
                className={styles.tidy}
                onClick={() => tidy.press(canUndo)}
                aria-disabled={shown === 'tidied' || undefined}
            >
                {Object.entries(TIDY_LABELS).map(([face, label]) => (
                    <span key={face} className={styles.tidyLabel} data-shown={face === shown}>
                        {label}
                    </span>
                ))}
            </button>
            <TidyStatus tidy={tidy} />
        </>
    );
};

// The phone renders it without the button, for a gather and its Undo in the
// chat's card group menu.
const TidyStatus = ({ tidy }: { tidy: TidyButton }) => (
    <span className={styles.tidyStatus} aria-live="polite">
        {tidy.message}
    </span>
);

/**
 * The tools row over the workspace: the Chat/Activity pill and the collapse
 * toggle spanning the chat column, the conversation's title riding the
 * canvas' left edge, the card-type filters at the far right. On a phone the
 * row turns into a Chat / Activity / Canvas switch plus a ⋮ menu, with the
 * filters on a strip over the sheet (the title stays in the bar there).
 */
const WorkspaceToolbar = ({
    chatTab,
    onChatTab,
    chatCollapsed,
    onChatCollapsed,
    cardTabs,
    cardsTab,
    onCardsTab,
    solo,
    readOnly,
    title,
    onEditTitle,
    phone,
    onNewChat,
    onCustomize,
    onShare,
    note,
    tidy,
    canUndo,
}: WorkspaceToolbarProps) => {
    if (phone) {
        const view = chatCollapsed ? 'canvas' : chatTab;
        const items: MoreMenuItem[] = [
            { label: 'New Chat', icon: 'ask', onSelect: onNewChat },
            { label: 'Customize', icon: 'edit', onSelect: onCustomize },
            ...(onShare ? [{ label: 'Share', icon: 'share' as const, onSelect: onShare }] : []),
        ];

        return (
            <>
                <div className={classNames(styles.wsTools, styles.wsToolsPhone)}>
                    {!solo && (
                        <SegmentedTabs
                            tabs={PHONE_TABS}
                            value={view}
                            onChange={(id) => {
                                if (id === 'canvas') {
                                    onChatCollapsed(true);
                                } else {
                                    onChatCollapsed(false);
                                    onChatTab(id as ChatTab);
                                }
                            }}
                        />
                    )}
                    {note}
                    {!readOnly && <MoreMenu items={items} />}
                    {tidy && <TidyStatus tidy={tidy} />}
                </div>
                {/* The filters ride a strip over the sheet's top edge — only
                    while the sheet is what's on screen. */}
                {cardTabs && (solo || chatCollapsed) && (
                    <div className={styles.cardTabsPhone}>
                        <SegmentedTabs tabs={cardTabs} value={cardsTab} onChange={onCardsTab} />
                    </div>
                )}
            </>
        );
    }

    return (
        <div className={classNames(styles.wsTools, solo && styles.wsToolsSolo)}>
            <div
                className={classNames(
                    styles.wsToolsLeft,
                    chatCollapsed && styles.wsToolsLeftCollapsed,
                    solo && styles.wsToolsLeftGone,
                )}
            >
                <div
                    className={classNames(styles.chatTabs, chatCollapsed && styles.chatTabsHidden)}
                >
                    <SegmentedTabs
                        tabs={CHAT_TABS}
                        value={chatTab}
                        onChange={(id) => onChatTab(id as ChatTab)}
                    />
                </div>
                <button
                    type="button"
                    className={styles.chatCollapse}
                    data-collapsed={chatCollapsed}
                    aria-label={chatCollapsed ? 'Expand chat' : 'Collapse chat'}
                    onClick={() => onChatCollapsed(!chatCollapsed)}
                >
                    <Icon name="collapse" />
                </button>
            </div>
            <p
                className={classNames(
                    styles.title,
                    chatCollapsed && styles.titleShifted,
                    solo && styles.titleSolo,
                )}
            >
                <TitleText title={title} />
                {!readOnly && (
                    <button
                        type="button"
                        className={styles.editTitle}
                        aria-label="Rename"
                        onClick={onEditTitle}
                    >
                        <Icon name="edit-title" />
                    </button>
                )}
                {note && <span className={styles.titleNote}>{note}</span>}
            </p>
            {(cardTabs || tidy) && (
                <div className={styles.cardTabs}>
                    {tidy && <TidyControl tidy={tidy} canUndo={canUndo} />}
                    {cardTabs && (
                        <SegmentedTabs tabs={cardTabs} value={cardsTab} onChange={onCardsTab} />
                    )}
                </div>
            )}
        </div>
    );
};

export default WorkspaceToolbar;
