'use client';

import classNames from 'classnames';
import Link from 'next/link';
import { type RefObject, useEffect, useState } from 'react';

import DataAvailabilityPanel from './DataAvailabilityPanel';
import { useDataAvailability } from '../hooks/useDataAvailability';
import styles from './StudioLanding.module.scss';
import type { SavedRead } from '../hooks/useSavedRead';
import PromptForm, { type PromptField } from '../prompt/PromptForm';

import Button from '@/components/atoms/Button/Button';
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
    // The conversation being read, from a row or the page's own address.
    reading: SavedRead | null;
    onOpenSaved: (id: string) => void;
    // Staggering out on the way to the workspace.
    leaving: boolean;
    // A guest past the free prompts: shown in place of the prompt.
    wall?: React.ReactNode;
};

/**
 * The Studio landing: eyebrow, title, lead, the "What data is available?"
 * link and its drawer, the prompt, and the two panels under a segmented
 * switch, "Try one of these" and "My History".
 */
const StudioLanding = ({
    query,
    onQueryChange,
    onBegin,
    examples,
    inputRef,
    history,
    reading,
    onOpenSaved,
    leaving,
    wall,
}: StudioLandingProps) => {
    const [tab, setTab] = useState<'try' | 'history'>('try');
    // The "What data is available?" drawer, whose two halves are read from
    // the site's routes when it opens.
    const data = useDataAvailability();
    // The landing mounts on a fresh Studio and again on "New chat", so the
    // caret waits in the prompt either way and typing can start at once.
    useEffect(() => {
        inputRef.current?.focus({ preventScroll: true });
        // Mount only, as DataPrompt's autoFocus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <div className={classNames(styles.stage, leaving && styles.stageOut)}>
            <p className={styles.eyebrow} data-reveal="text">
                Start exploring
            </p>
            <h1 className={styles.title} data-reveal="text" style={revealIndex(1)}>
                From questions to&nbsp;insights
            </h1>
            <p className={styles.lead} data-reveal="text" style={revealIndex(2)}>
                Describe it in your own words and Studio does the rest — querying live data, running
                analysis across datasets, and building charts on your canvas for you to edit and
                share.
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

            {/* Mounted before it says anything, so a screen reader announces it. */}
            <div className={styles.unopened} role="status">
                {reading?.status === 'gone' && (
                    <p>This conversation was deleted, or is not in your account.</p>
                )}
                {(reading?.status === 'failed' || reading?.status === 'retrying') && (
                    <>
                        <p>Couldn&apos;t open the conversation.</p>
                        <Button
                            variant="bordered"
                            small
                            disabled={reading.status === 'retrying'}
                            onClick={() => onOpenSaved(reading.id)}
                        >
                            {reading.status === 'retrying' ? 'Opening…' : 'Try again'}
                        </Button>
                    </>
                )}
            </div>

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

                    {/* Both panels stay mounted in one grid cell, so the swap
                        never moves the centred stage. */}
                    <div className={styles.panels}>
                        <div
                            className={classNames(styles.panel, tab === 'try' && styles.panelOpen)}
                            inert={tab !== 'try'}
                        >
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
                        {history && (
                            <div
                                className={classNames(
                                    styles.panel,
                                    tab === 'history' && styles.panelOpen,
                                )}
                                inert={tab !== 'history'}
                            >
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
                                                    reading?.id === saved.id &&
                                                        (reading.status === 'loading' ||
                                                            reading.status === 'retrying') &&
                                                        styles.suggestionBusy,
                                                )}
                                                onClick={() => onOpenSaved(saved.id)}
                                            >
                                                <span className={styles.historyTitle}>
                                                    {saved.title}
                                                </span>
                                                <span className={styles.historyDate}>
                                                    {new Date(saved.updatedAt).toLocaleDateString(
                                                        'en-GB',
                                                        {
                                                            day: 'numeric',
                                                            month: 'short',
                                                        },
                                                    )}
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
                        )}
                    </div>
                </>
            )}
        </div>
    );
};

export default StudioLanding;
