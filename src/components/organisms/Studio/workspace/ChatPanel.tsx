'use client';

import classNames from 'classnames';
import { Fragment, useEffect, useId, useRef } from 'react';

import ActivityLog from './ActivityLog';
import ChatMessage from './ChatMessage';
import styles from './ChatPanel.module.scss';
import ClarifyPicker from './ClarifyPicker';
import PlanCard from './PlanCard';
import StatusLine from './StatusLine';
import { type GatherAction, iconOf } from './WidgetChips';
import type { CardView } from '../canvas/layout';
import type { useChat } from '../hooks/useChat';
import CharCount from '../prompt/CharCount';
import PromptForm, { type PromptField } from '../prompt/PromptForm';

import Icon from '@/components/atoms/Icon/Icon';
import type { ShareMark } from '@/lib/chat/history';
import { messageTurns, plansByTurn } from '@/lib/studio/activityView';
import {
    amendmentCount as countAmendment,
    composerField,
    composerMode,
    type EditTarget,
    followUpAction,
} from '@/lib/studio/composer';
import { pageTurnReplyAt, shareMarkAfter } from '@/lib/studio/transcript';
import { widgetTitle } from '@/lib/studio/widgetTitle';

export type ChatTab = 'chat' | 'activity';

type ChatPanelProps = {
    chat: ReturnType<typeof useChat>;
    tab: ChatTab;
    collapsed: boolean;
    gone: boolean;
    readOnly: boolean;
    autoFocus?: boolean;
    wall?: React.ReactNode;
    arrival?: React.ReactNode;
    shareMarks: ShareMark[];
    titles: Record<string, string>;
    views: Record<string, CardView>;
    onCanvas: (id: string) => boolean;
    onGo: (id: string) => void;
    onAdd: (id: string) => void;
    onRemove: (id: string) => void;
    gather?: GatherAction;
    // Set by a card's "Ask follow up": the next message has the card's component_ref, so the agent
    // answers about (or reworks) that card.
    editTarget: EditTarget | null;
    onClearEditTarget: () => void;
    draft: string;
    onDraftChange: (draft: string) => void;
};

const ChatPanel = ({
    chat,
    tab,
    collapsed,
    gone,
    readOnly,
    autoFocus = false,
    wall,
    arrival,
    shareMarks,
    titles,
    views,
    onCanvas,
    onGo,
    onAdd,
    onRemove,
    gather,
    editTarget,
    onClearEditTarget,
    draft: follow,
    onDraftChange: setFollow,
}: ChatPanelProps) => {
    const scrollRef = useRef<HTMLDivElement>(null);
    const followRef = useRef<PromptField>(null);
    const countId = useId();

    useEffect(() => {
        const field = followRef.current;

        if (autoFocus && field) {
            // The page is already placed, so focusing must not scroll it. Text typed while the
            // landing left is already in the field, and what follows goes after it.
            field.focus({ preventScroll: true });
            field.setSelectionRange(field.value.length, field.value.length);
        }
        // Mount only. A later flip of `autoFocus` (a resize across the phone
        // breakpoint) must not pull focus from wherever the user has moved.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Keeps the transcript at the latest turn as it streams, and as the input grows under it, which
    // takes the room out of this box while the browser keeps its scrollTop.
    useEffect(() => {
        const el = scrollRef.current;

        if (el) {
            el.scrollTop = el.scrollHeight;
        }
    }, [chat.messages, chat.queued, chat.status, chat.statusDetail, follow]);

    // The words re-render only the reply's message (useStreamedText), so the scroll runs a frame
    // later, after it has.
    const { store: replyStore } = chat.replyStream;

    useEffect(() => {
        let frame = 0;
        const unsubscribe = replyStore.subscribe(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                const el = scrollRef.current;

                if (el) {
                    el.scrollTop = el.scrollHeight;
                }
            });
        });

        return () => {
            unsubscribe();
            cancelAnimationFrame(frame);
        };
    }, [replyStore]);

    const amendmentCount = countAmendment(follow, chat.plan);
    const mode = composerMode({ walled: !!wall, plan: chat.plan, clarify: !!chat.clarify });
    const field = composerField({ plan: chat.plan, editTarget });

    const sendFollow = () => {
        const action = followUpAction({ draft: follow, plan: chat.plan, editTarget });

        switch (action.kind) {
            case 'hold':
                return;
            case 'amend':
                chat.respondPlan('amend', action.text);
                break;
            case 'card':
                chat.send(action.text, action.options);
                onClearEditTarget();
                break;
            case 'send':
                chat.send(action.text);
                break;
        }

        setFollow('');
    };

    const cardTitles = Object.fromEntries(
        chat.widgets.map((widget) => [widget.id, titles[widget.id] ?? widgetTitle(widget)]),
    );
    const cardIcons = Object.fromEntries(
        chat.widgets.map((widget) => [widget.id, iconOf(widget, views[widget.id])]),
    );
    const turns = messageTurns(chat.messages, chat.activity);
    const plans = plansByTurn(chat.messages, turns);

    const isReply = (index: number) =>
        chat.messages[index]?.role === 'bot' &&
        pageTurnReplyAt(chat.messages, turns[index]) === index;

    const sharedAfter = (index: number) =>
        !readOnly &&
        shareMarks.some((mark) => !mark.kind && shareMarkAfter(chat.messages, mark) === index);

    return (
        <div
            className={classNames(
                styles.chatPanel,
                collapsed && styles.chatHidden,
                gone && styles.chatGone,
            )}
        >
            <div className={styles.views}>
                <div
                    className={classNames(styles.view, tab !== 'activity' && styles.viewActive)}
                    aria-hidden={tab === 'activity'}
                >
                    <div ref={scrollRef} className={styles.chatScroll}>
                        {arrival}
                        {chat.messages.map((message, index) => {
                            const turn = turns[index];

                            return (
                                <Fragment key={index}>
                                    <ChatMessage
                                        message={message}
                                        stream={isReply(index) ? chat.replyStream : undefined}
                                        isLast={index === chat.messages.length - 1}
                                        turnWidgets={chat.widgets.filter(
                                            (widget) => widget.turn === turn,
                                        )}
                                        turn={turn}
                                        titles={titles}
                                        views={views}
                                        onCanvas={onCanvas}
                                        onGo={onGo}
                                        onAdd={onAdd}
                                        onRemove={onRemove}
                                        onFollowup={chat.send}
                                        onApplyChoice={chat.applyChoice}
                                        readOnly={readOnly}
                                        gather={gather}
                                    />
                                    {sharedAfter(index) && (
                                        <p className={styles.shareMark}>
                                            <Icon name="lock" className={styles.shareMarkIcon} />
                                            Messages beyond this point are only visible to you
                                        </p>
                                    )}
                                </Fragment>
                            );
                        })}
                        {/* One mount for the whole turn, so the line keeps its counter and live
                            region when the answer starts. */}
                        {chat.thinking && (
                            <StatusLine
                                status={chat.status}
                                detail={chat.statusDetail}
                                since={chat.statusSince}
                                stalled={chat.stalled}
                                onStop={chat.stop}
                            />
                        )}
                        {chat.queued.map((item) => (
                            <div key={item.id} className={styles.queued}>
                                <p className={classNames(styles.chatBubble, styles.queuedBubble)}>
                                    {item.card?.title && (
                                        <span className={styles.chatBubbleCard}>
                                            About “{item.card.title}”
                                        </span>
                                    )}
                                    {item.text}
                                </p>
                                <button
                                    type="button"
                                    className={styles.queuedRemove}
                                    aria-label="Remove this queued message"
                                    onClick={() => chat.unqueue(item.id)}
                                >
                                    ✕
                                </button>
                            </div>
                        ))}
                    </div>
                    {!readOnly && (
                        <div className={styles.chatFoot}>
                            {chat.plan && (
                                <PlanCard
                                    plan={chat.plan}
                                    onApprove={() => chat.respondPlan('approve')}
                                    onCancel={() => chat.respondPlan('reject')}
                                    // Switching goes with amending, which the wall takes away with
                                    // the input.
                                    onSwitch={wall ? undefined : chat.switchChoice}
                                />
                            )}
                            {mode === 'wall' ? (
                                wall
                            ) : mode === 'clarify' && chat.clarify ? (
                                <ClarifyPicker
                                    clarify={chat.clarify}
                                    onAnswer={chat.answerClarify}
                                    onSkip={chat.skipClarify}
                                />
                            ) : (
                                <>
                                    {editTarget && (
                                        <div className={styles.editTarget}>
                                            <span className={styles.editTargetLabel}>
                                                About “{editTarget.title}”
                                            </span>
                                            <button
                                                type="button"
                                                className={styles.editTargetClear}
                                                aria-label="Stop asking about this card"
                                                onClick={onClearEditTarget}
                                            >
                                                ✕
                                            </button>
                                        </div>
                                    )}
                                    <PromptForm
                                        variant="chat"
                                        grow
                                        inputRef={followRef}
                                        value={follow}
                                        onChange={setFollow}
                                        onSubmit={sendFollow}
                                        placeholder={field.placeholder}
                                        label={field.label}
                                        submitLabel="Send"
                                        invalid={amendmentCount.over}
                                        describedBy={countId}
                                    />
                                    <CharCount id={countId} text={amendmentCount} />
                                </>
                            )}
                            <p className={styles.chatNote}>
                                AI tools can make mistakes, always verify results.
                            </p>
                        </div>
                    )}
                </div>
                <div
                    className={classNames(styles.view, tab === 'activity' && styles.viewActive)}
                    aria-hidden={tab !== 'activity'}
                >
                    <div className={classNames(styles.chatScroll, styles.activityScroll)}>
                        <ActivityLog
                            activity={chat.activity}
                            cardTitles={cardTitles}
                            cardIcons={cardIcons}
                            plans={plans}
                            thinking={chat.thinking}
                            waiting={!!(chat.plan || chat.clarify)}
                            onCanvas={onCanvas}
                            onViewCard={onGo}
                        />
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ChatPanel;
