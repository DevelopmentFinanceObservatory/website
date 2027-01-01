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

// A cut title opens whole in a popup. One that fits stays plain text, out of the tab order.
const TitleText = ({ title }: { title: string }) => {
    const slot = useRef<HTMLSpanElement>(null);
    const [cut, setCut] = useState(false);

    useEffect(() => {
        const element = slot.current;

        if (!element) {
            return;
        }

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
    cardTabs: readonly SegmentedTab[] | null;
    cardsTab: string;
    onCardsTab: (id: string) => void;
    // A canvas or card share has no chat, and a read-only sheet cannot be renamed.
    solo: boolean;
    readOnly: boolean;
    title: string;
    onEditTitle: () => void;
    phone: boolean;
    onNewChat: () => void;
    onCustomize: () => void;
    onShare?: () => void;
    note?: React.ReactNode;
    // A phone shows no Tidy, since every row there wraps to one card per line.
    tidy?: TidyButton;
    canUndo: boolean;
    tidyMessage?: string;
};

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

// A phone renders it without the button, for a gather and its Undo in the card group menu.
const TidyStatus = ({ message }: { message: string }) => (
    <span className={styles.tidyStatus} aria-live="polite">
        {message}
    </span>
);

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
