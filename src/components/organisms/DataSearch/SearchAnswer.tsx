'use client';

import { type ReactNode, useEffect, useState } from 'react';

import styles from './DataSearch.module.scss';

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
import type { GraphRef, PartlessAnswer } from '@/lib/search/types';

export const usePlaceCatalogue = (place: string | null) => {
    const [loaded, setLoaded] = useState<{
        place: string;
        catalogue: PlaceCatalogue | null;
    } | null>(null);

    useEffect(() => {
        if (!place) {
            return;
        }

        const controller = new AbortController();

        void fetchPlaceCatalogue(place, controller.signal).then((catalogue) => {
            if (!controller.signal.aborted) {
                setLoaded({ place, catalogue });
            }
        });

        return () => controller.abort();
    }, [place]);

    const current = loaded?.place === place ? loaded : null;

    return { placeCatalogue: current?.catalogue ?? null, pending: !!place && !current };
};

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

const StartingPoint = ({
    catalogue,
    place,
    onRun,
    onStartNew,
}: {
    catalogue: SearchCatalogue | null;
    place: GraphRef | null;
    onRun: (text: string) => void;
    onStartNew: () => void;
}) => {
    const { placeCatalogue, pending } = usePlaceCatalogue(place?.ref ?? null);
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

const OutOfScope = ({
    catalogue,
    place,
    onRun,
    onStartNew,
    onShowCatalogue,
}: {
    catalogue: SearchCatalogue | null;
    place: string | null;
    onRun: (text: string) => void;
    onStartNew: () => void;
    onShowCatalogue: () => void;
}) => {
    const { placeCatalogue, pending } = usePlaceCatalogue(place);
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

/** requires_analysis: search has no data to show, so Studio takes it. With no `onStudio`, the
 *  route's Studio card beside it is the answer's one way to Studio. `onData` adds "Search the data
 *  instead" in the catalogue link's place, so the row fits the callout's width on one line. */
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

const SearchAnswer = ({
    answer,
    catalogue,
    onRun,
    onStartNew,
    onShowCatalogue,
    onStudio,
    onData,
}: {
    answer: PartlessAnswer;
    catalogue: SearchCatalogue | null;
    onRun: (text: string) => void;
    onStartNew: () => void;
    onShowCatalogue: () => void;
    // Absent while the route's Studio card stands in for it.
    onStudio?: () => void;
    onData?: () => void;
}) => {
    const place = answer.scope.place ?? null;

    if (answer.kind === 'catalogue') {
        return (
            <StartingPoint
                catalogue={catalogue}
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
            place={place?.ref ?? null}
            onRun={onRun}
            onStartNew={onStartNew}
            onShowCatalogue={onShowCatalogue}
        />
    );
};

export default SearchAnswer;
