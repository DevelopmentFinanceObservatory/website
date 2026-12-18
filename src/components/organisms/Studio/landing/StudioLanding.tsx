'use client';

import classNames from 'classnames';
import Link from 'next/link';
import { type RefObject, useEffect, useRef, useState } from 'react';

import DataAvailabilityPanel from './DataAvailabilityPanel';
import { useStudioModel } from '../hooks/studioContext';
import { useDataAvailability } from '../hooks/useDataAvailability';
import styles from './StudioLanding.module.scss';
import { usePanelsHeight } from './usePanelsHeight';
import PromptForm, { type PromptField } from '../prompt/PromptForm';

import Icon from '@/components/atoms/Icon/Icon';
import SegmentedTabs from '@/components/molecules/SegmentedTabs/SegmentedTabs';
import { revealIndex } from '@/hooks/useReveal';
import type { ConversationMeta } from '@/lib/chat/historyClient';
import { DATA_AVAILABILITY_PROMPT } from '@/lib/studio/examples';
import type { PromptSource } from '@/lib/studio/wire';

const LANDING_TABS = [
    { id: 'try', label: 'Try one of these' },
    { id: 'history', label: 'My History' },
] as const;

type StudioLandingProps = {
    query: string;
    onQueryChange: (value: string) => void;
    // Start a canvas from the prompt or a suggestion, with the source of a
    // picked question.
    onBegin: (text: string, source?: PromptSource) => void;
    // The visit's example prompts (pickExamples), drawn by the page.
    examples: readonly string[];
    inputRef: RefObject<PromptField | null>;
    // The account's recent canvases (the three most recent are shown); null
    // for a guest — no switch, the suggestions alone.
    history: ConversationMeta[] | null;
    // The row being fetched (click → open), so a double-click is ignored.
    openingId: string | null;
    onOpenHistory: (item: ConversationMeta) => void;
    // Staggering out on the way to the workspace.
    leaving: boolean;
    // A guest past the free prompts: shown in place of the prompt.
    wall?: React.ReactNode;
};

/** A heading whose last word never wraps alone onto a line of its own. */
const unorphaned = (text: string): string => text.replace(/ (\S+)$/, '\u00a0$1');

/**
 * The Studio landing: eyebrow, title, lead, the "What data is available?"
 * link and its drawer, the prompt, and the two panels under a segmented
 * switch, "Try one of these" and "My History". The eyebrow, title, and lead
 * come from the CMS (`studioPage`) through the Studio's model.
 */
const StudioLanding = ({
    query,
    onQueryChange,
    onBegin,
    examples,
    inputRef,
    history,
    openingId,
    onOpenHistory,
    leaving,
    wall,
}: StudioLandingProps) => {
    const { copy } = useStudioModel();
    const [tab, setTab] = useState<'try' | 'history'>('try');
    // The "What data is available?" drawer, whose two halves are read from
    // the site's routes when it opens.
    const data = useDataAvailability();
    const tryPanelRef = useRef<HTMLDivElement>(null);
    const historyPanelRef = useRef<HTMLDivElement>(null);
    const panelsHeight = usePanelsHeight([tryPanelRef, historyPanelRef]);

    // The landing mounts on a fresh Studio and again on "New chat", so the
    // caret waits in the prompt either way and typing can start at once.
    useEffect(() => {
        inputRef.current?.focus({ preventScroll: true });
        // Mount only, as DataPrompt's autoFocus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // A share has no landing, and passes no copy for one.
    if (!copy) {
        return null;
    }

    return (
        <div className={classNames(styles.stage, leaving && styles.stageOut)}>
            <p className={styles.eyebrow} data-reveal="text">
                {copy.eyebrow}
            </p>
            <h1 className={styles.title} data-reveal="text" style={revealIndex(1)}>
                {unorphaned(copy.title)}
            </h1>
            <p className={styles.lead} data-reveal="text" style={revealIndex(2)}>
                {copy.lead}
            </p>
            <button
                type="button"
                className={styles.dataLink}
                data-reveal="text"
                style={revealIndex(3)}
                onClick={() => data.onOpenChange(true)}
            >
                What data is available?
            </button>
            <DataAvailabilityPanel
                open={data.open}
                onOpenChange={data.onOpenChange}
                counts={data.counts}
                sources={data.sources}
                // Past the wall there is nothing to start, so no follow-up.
                onAsk={
                    wall
                        ? null
                        : () => {
                              data.onOpenChange(false);
                              onBegin(DATA_AVAILABILITY_PROMPT, 'availability');
                          }
                }
            />

            {wall ? (
                <div data-reveal style={revealIndex(4)}>
                    {wall}
                </div>
            ) : (
                <PromptForm
                    value={query}
                    onChange={onQueryChange}
                    onSubmit={() => onBegin(query)}
                    placeholder="Start with a question, topic, or idea..."
                    label="Start with a question, topic, or idea"
                    submitLabel="Start"
                    grow
                    inputRef={inputRef}
                    data-reveal
                    style={revealIndex(4)}
                />
            )}

            {/* Past the wall there is nothing to start — the suggestions go too. */}
            {!wall && (
                <>
                    {history && (
                        <div className={styles.tabs} data-reveal style={revealIndex(5)}>
                            <SegmentedTabs
                                tabs={LANDING_TABS}
                                value={tab}
                                onChange={(id) => setTab(id as 'try' | 'history')}
                            />
                        </div>
                    )}

                    {/* Both panels stay mounted in grid-rows accordions — the swap
                animates height instead of snapping. The wrapper reserves the
                taller panel's height so the centred stage never shifts. */}
                    <div
                        className={styles.panels}
                        style={panelsHeight ? { minHeight: panelsHeight } : undefined}
                    >
                        <div
                            className={classNames(
                                styles.accordion,
                                tab === 'try' && styles.accordionOpen,
                            )}
                        >
                            <div ref={tryPanelRef} className={styles.accordionInner}>
                                <div
                                    className={styles.suggestions}
                                    data-reveal-group="trigger"
                                    data-visual-noise
                                >
                                    {examples.map((suggestion, index) => (
                                        <button
                                            key={suggestion}
                                            type="button"
                                            className={styles.suggestion}
                                            data-reveal
                                            style={revealIndex(index)}
                                            onClick={() => onBegin(suggestion, 'example')}
                                        >
                                            {suggestion}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>
                        {history && (
                            <div
                                className={classNames(
                                    styles.accordion,
                                    tab === 'history' && styles.accordionOpen,
                                )}
                            >
                                <div ref={historyPanelRef} className={styles.accordionInner}>
                                    {history.length === 0 ? (
                                        <p className={styles.historyEmpty}>
                                            No canvases yet — start your first one.
                                        </p>
                                    ) : (
                                        <div className={styles.suggestions}>
                                            {/* The three most recent; the rest live on /history. */}
                                            {history.slice(0, 3).map((saved) => (
                                                <button
                                                    key={saved.id}
                                                    type="button"
                                                    className={classNames(
                                                        styles.suggestion,
                                                        openingId === saved.id &&
                                                            styles.suggestionBusy,
                                                    )}
                                                    onClick={() => onOpenHistory(saved)}
                                                >
                                                    <span className={styles.historyTitle}>
                                                        {saved.title}
                                                    </span>
                                                    <span className={styles.historyDate}>
                                                        {new Date(
                                                            saved.updatedAt,
                                                        ).toLocaleDateString('en-GB', {
                                                            day: 'numeric',
                                                            month: 'short',
                                                        })}
                                                    </span>
                                                </button>
                                            ))}
                                            {history.length > 3 && (
                                                <Link href="/history" className={styles.historyAll}>
                                                    See all {history.length} in My History
                                                    <Icon
                                                        name="arrow"
                                                        className={styles.historyAllIcon}
                                                    />
                                                </Link>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
};

export default StudioLanding;
