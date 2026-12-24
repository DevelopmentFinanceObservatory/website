'use client';

import classNames from 'classnames';
import { useEffect, useRef, useState } from 'react';

import { TIDY_LABELS, type TidyButton } from '../hooks/useTidyButton';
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
    // and a tidy would size each card for a line of its own.
    tidy?: TidyButton;
    // True while the board holds the snapshot the button's Undo restores. The
    // reader moving a card, or a card arriving, drops it.
    canUndo: boolean;
    // The polite live region's line after the last Tidy, Gather or Undo.
    tidyMessage?: string;
};

// A quiet text button beside the filter pills. Every label sits in one grid
// cell, so the button keeps the width of the longest and the pills stay put.
const TidyControl = ({
    tidy,
    canUndo,
    message,
}: {
    tidy: TidyButton;
    canUndo: boolean;
    message: string;
}) => {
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
            <TidyStatus message={message} />
        </>
    );
};

// The phone renders it without the button, for a gather and its Undo in the
// chat's card group menu.
const TidyStatus = ({ message }: { message: string }) => (
    <span className={styles.tidyStatus} aria-live="polite">
        {message}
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
    tidyMessage = '',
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
                    {solo && note}
                    {!readOnly && <MoreMenu items={items} />}
                    {tidy && <TidyStatus message={tidyMessage} />}
                </div>
                {!solo && note && <div className={styles.notePhone}>{note}</div>}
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
                    {tidy && <TidyControl tidy={tidy} canUndo={canUndo} message={tidyMessage} />}
                    {cardTabs && (
                        <SegmentedTabs tabs={cardTabs} value={cardsTab} onChange={onCardsTab} />
                    )}
                </div>
            )}
        </div>
    );
};

export default WorkspaceToolbar;
