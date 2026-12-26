'use client';

import { type ReactNode, useEffect, useState } from 'react';

import styles from './DataSearch.module.scss';
import type { PartlessAnswer } from './useSearchRun';

import Button from '@/components/atoms/Button/Button';
import TryChips from '@/components/molecules/TryChips/TryChips';
import {
    declinedExamples,
    placeScopeLine,
    scopeLine,
    type CatalogueExample,
    type PlaceCatalogue,
    type SearchCatalogue,
} from '@/lib/search/catalogue';
import { fetchPlaceCatalogue } from '@/lib/search/placeCatalogue';
import type { GraphRef } from '@/lib/search/types';

/** One country's catalogue from `?place=`, and whether it is still on its
 *  way. No place reads nothing. */
export const usePlaceCatalogue = (place: string | null, apiVersion: 1 | 2) => {
    const [loaded, setLoaded] = useState<{
        place: string;
        apiVersion: 1 | 2;
        catalogue: PlaceCatalogue | null;
    } | null>(null);

    useEffect(() => {
        if (!place) {
            return;
        }

        const controller = new AbortController();

        void fetchPlaceCatalogue(place, apiVersion, controller.signal).then((catalogue) => {
            if (!controller.signal.aborted) {
                setLoaded({ place, apiVersion, catalogue });
            }
        });

        return () => controller.abort();
    }, [place, apiVersion]);

    const current = loaded?.place === place && loaded.apiVersion === apiVersion ? loaded : null;

    return { placeCatalogue: current?.catalogue ?? null, pending: !!place && !current };
};

/** The answer's actions row: an optional lead action, Start New, then an
 *  optional quiet arrow that runs the catalogue query or links to the
 *  source list. */
const AnswerActions = ({
    lead,
    onStartNew,
    away,
}: {
    lead?: React.ReactNode;
    onStartNew: () => void;
    away?: { label: string } & ({ run: () => void } | { href: string });
}) => (
    <div className={styles.actions}>
        {lead}
        <Button variant="outline" onClick={onStartNew}>
            Start New
        </Button>
        {away === undefined ? null : 'href' in away ? (
            <Button variant="plain" icon="arrow" className={styles.quietAction} href={away.href}>
                {away.label}
            </Button>
        ) : (
            <Button variant="plain" icon="arrow" className={styles.quietAction} onClick={away.run}>
                {away.label}
            </Button>
        )}
    </div>
);

/** The examples as the landing's Try chips. A click runs the sentence. */
const AnswerExamples = ({
    examples,
    onRun,
}: {
    examples: CatalogueExample[];
    onRun: (text: string) => void;
}) =>
    examples.length > 0 ? (
        <TryChips
            examples={examples.map((example) => example.text)}
            onPick={onRun}
            className={styles.answerTry}
        />
    ) : null;

/** The starting point: what DFO holds and example sentences, for the whole
 *  catalogue or, with a place, for one country from `?place=`. */
const StartingPoint = ({
    catalogue,
    apiVersion,
    place,
    onRun,
    onStartNew,
}: {
    catalogue: SearchCatalogue | null;
    apiVersion: 1 | 2;
    place: GraphRef | null;
    onRun: (text: string) => void;
    onStartNew: () => void;
}) => {
    const { placeCatalogue, pending } = usePlaceCatalogue(place?.ref ?? null, apiVersion);
    const examples = (place ? placeCatalogue : catalogue)?.examples ?? [];

    return (
        <>
            <div className={styles.startingPoint}>
                {place && <h2 className={styles.startingTitle}>Data on {place.label}</h2>}
                {pending ? (
                    <p className={styles.stepsLine} aria-live="polite">
                        Reading the catalogue…
                    </p>
                ) : (
                    <p className={styles.scopeLine}>
                        {place
                            ? placeScopeLine(placeCatalogue?.counts ?? null, place.label)
                            : scopeLine(catalogue?.counts ?? null)}
                    </p>
                )}
                <AnswerActions
                    onStartNew={onStartNew}
                    away={{ label: 'See every source', href: '/data/sources' }}
                />
            </div>
            <AnswerExamples examples={examples} onRun={onRun} />
        </>
    );
};

export const SearchDecline = ({
    reason,
    children,
}: {
    reason: Extract<PartlessAnswer, { kind: 'declined' }>['reason'];
    children?: ReactNode;
}) => (
    <div className={styles.callout}>
        {reason === 'requires_analysis' ? (
            <>
                <p className={styles.calloutTitle}>This question needs analysis.</p>
                <p className={styles.calloutText}>
                    Search finds and downloads data. Studio can plan the analysis, run it and show
                    its working.
                </p>
            </>
        ) : (
            <>
                <p className={styles.calloutTitle}>That’s outside what DFO covers.</p>
                <p className={styles.calloutText}>
                    DFO answers questions about development finance and the data around it, such as
                    aid, debt, health, population and the economy.
                </p>
            </>
        )}
        {children}
    </div>
);

/** out_of_scope: the scope of DFO and three examples to run instead. */
const OutOfScope = ({
    catalogue,
    apiVersion,
    place,
    onRun,
    onStartNew,
    onShowCatalogue,
}: {
    catalogue: SearchCatalogue | null;
    apiVersion: 1 | 2;
    place: string | null;
    onRun: (text: string) => void;
    onStartNew: () => void;
    onShowCatalogue: () => void;
}) => {
    const { placeCatalogue, pending } = usePlaceCatalogue(place, apiVersion);
    const examples = pending ? [] : declinedExamples(catalogue, placeCatalogue);

    return (
        <>
            <SearchDecline reason="out_of_scope">
                <AnswerActions
                    onStartNew={onStartNew}
                    away={{ label: 'See what data DFO holds', run: onShowCatalogue }}
                />
            </SearchDecline>
            <AnswerExamples examples={examples} onRun={onRun} />
        </>
    );
};

/** requires_analysis: search holds no data to show, so Studio takes it.
 *  With no `onStudio`, the route's Studio card beside it is the answer's
 *  one way to Studio. `onData` adds "Search the data instead", which
 *  searches the question as data and takes the catalogue link's place, so
 *  the row fits the callout's width on one line. */
const RequiresAnalysis = ({
    onStudio,
    onData,
    onStartNew,
    onShowCatalogue,
}: {
    onStudio?: () => void;
    onData?: () => void;
    onStartNew: () => void;
    onShowCatalogue: () => void;
}) => (
    <SearchDecline reason="requires_analysis">
        <AnswerActions
            lead={
                <>
                    {onStudio && (
                        <Button icon="arrow" onClick={onStudio}>
                            Ask in Studio
                        </Button>
                    )}
                    {onData && (
                        <Button variant="outline" onClick={onData}>
                            Search the data instead
                        </Button>
                    )}
                </>
            }
            onStartNew={onStartNew}
            away={onData ? undefined : { label: 'See what data DFO holds', run: onShowCatalogue }}
        />
    </SearchDecline>
);

/**
 * The body of an answer with no parts, under the page's "Your Query" heading:
 * the starting point for a catalogue answer, a callout for a declined one,
 * each with an actions row led by Start New and the examples as Try chips.
 * Examples come from the catalogue the page loaded on the server, or from
 * `?place=` when the answer names a confirmed country.
 */
const SearchAnswer = ({
    answer,
    catalogue,
    apiVersion = 1,
    onRun,
    onStartNew,
    onShowCatalogue,
    onStudio,
    onData,
}: {
    answer: PartlessAnswer;
    catalogue: SearchCatalogue | null;
    apiVersion?: 1 | 2;
    // Runs an example sentence as a fresh search.
    onRun: (text: string) => void;
    // Returns to the landing with an empty, focused prompt.
    onStartNew: () => void;
    // Shows the whole catalogue's starting point, with no search call.
    onShowCatalogue: () => void;
    // Hands the question to Studio. Absent while the route's Studio card
    // stands in for it.
    onStudio?: () => void;
    // Searches a requires_analysis question as data, beside its Studio action.
    onData?: () => void;
}) => {
    const place = answer.scope.place ?? null;

    if (answer.kind === 'catalogue') {
        return (
            <StartingPoint
                catalogue={catalogue}
                apiVersion={apiVersion}
                place={place}
                onRun={onRun}
                onStartNew={onStartNew}
            />
        );
    }

    if (answer.reason === 'requires_analysis') {
        return (
            <RequiresAnalysis
                onStudio={onStudio}
                onData={onData}
                onStartNew={onStartNew}
                onShowCatalogue={onShowCatalogue}
            />
        );
    }

    return (
        <OutOfScope
            catalogue={catalogue}
            apiVersion={apiVersion}
            place={place?.ref ?? null}
            onRun={onRun}
            onStartNew={onStartNew}
            onShowCatalogue={onShowCatalogue}
        />
    );
};

export default SearchAnswer;
