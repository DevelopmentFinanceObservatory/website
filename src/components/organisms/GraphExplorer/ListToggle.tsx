'use client';

import { createContext, useContext, useMemo } from 'react';

import { useExplorerData } from './useExplorerData';
import styles from './ListToggle.module.scss';

import { count } from '@/lib/graphExplorer/counts';
import {
    datasetOrigin,
    filterNote,
    landedUsage,
    LIST_HEAD,
    termOrigin,
    type ListHead,
    type Matches,
    type TermSources,
} from '@/lib/graphExplorer/lists';
import type { Model } from '@/lib/graphExplorer/model';
import type { ProvenanceUsage } from '@/lib/graphExplorer/wire';

export const ListToggle = ({
    head,
    open,
    onToggle,
    noun,
    controls,
}: {
    head: ListHead<unknown>;
    open: boolean;
    onToggle: () => void;
    noun: string;
    controls: string;
}) => {
    if (!head.long) return null;
    const words = open ? `First ${LIST_HEAD}` : `All ${count(head.total)}`;
    return (
        <button
            type="button"
            className={styles.toggle}
            aria-expanded={open}
            aria-controls={controls}
            onClick={onToggle}
        >
            {`${words} ${noun}`}
        </button>
    );
};

export const CeilingNote = ({
    matches,
    then,
}: {
    matches: Matches<unknown>;
    /** What the reader can do to reach the rest, as a sentence, where there is a way. */
    then?: string;
}) => {
    if (matches.total <= matches.hits.length) return null;
    return (
        <p className={styles.note} role="status">
            The first {count(matches.hits.length)} of {count(matches.total)}.
            {then !== undefined && ` ${then}`}
        </p>
    );
};

export const FilterBox = ({
    value,
    onChange,
    label,
    placeholder = 'Filter by name or dcid',
}: {
    value: string;
    onChange: (value: string) => void;
    label: string;
    placeholder?: string;
}) => (
    <input
        type="search"
        className={styles.filter}
        placeholder={placeholder}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
    />
);

export const FilterNoteLine = ({
    text,
    matches,
    also,
}: {
    text: string;
    matches: Matches<unknown>;
    also?: string;
}) => {
    const note = filterNote(text, matches);
    if (note === null) return null;
    if (note.kind === 'noMatch') {
        return (
            <p className={styles.note} role="status">
                No entry matches “{note.text}”.
            </p>
        );
    }
    return (
        <CeilingNote
            matches={matches}
            then={also === undefined ? note.then : `${note.then} ${also}`}
        />
    );
};

export type ListOrigins = {
    readonly dataset: (dataset: ProvenanceUsage) => string | null;
    readonly term: (id: string) => string | null;
};

const TermSourcesContext = createContext<TermSources | null>(null);

/** Provides the outside usage documents and terms lists to every origin tag on a screen, merged
 *  once. The merged list keeps its identity while the lists do, so `outsideTerm` indexes it once
 *  however many links read it. */
export const TermSourcesProvider = ({ children }: { children: React.ReactNode }) => {
    const { usage, outside } = useExplorerData();
    const { base, un } = landedUsage(usage);
    const sources = useMemo(() => ({ usage: { base, un }, terms: outside }), [base, un, outside]);
    return <TermSourcesContext.Provider value={sources}>{children}</TermSourcesContext.Provider>;
};

export const useTermSources = (): TermSources => {
    const sources = useContext(TermSourcesContext);
    if (!sources) throw new Error('useTermSources is used outside TermSourcesProvider');
    return sources;
};

export const useListOrigins = (model: Model): ListOrigins => {
    const sources = useTermSources();
    return useMemo(
        () => ({
            dataset: (dataset) => datasetOrigin(dataset, sources.usage),
            term: (id) => termOrigin(model, sources, id),
        }),
        [model, sources],
    );
};
