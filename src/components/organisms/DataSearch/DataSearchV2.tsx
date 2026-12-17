'use client';

import classNames from 'classnames';
import { useRouter, useSearchParams } from 'next/navigation';
import {
    useCallback,
    useEffect,
    useEffectEvent,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react';

import styles from './DataSearch.module.scss';
import SearchAnswer from './SearchAnswer';
import StudioMove from './StudioMove';
import StudioOffer from './StudioOffer';
import { PartView, RefusalCallout } from './v2/PartView';

import Button from '@/components/atoms/Button/Button';
import DataPrompt from '@/components/molecules/DataPrompt/DataPrompt';
import StatTiles from '@/components/molecules/StatTiles/StatTiles';
import { revealIndex, useReveal } from '@/hooks/useReveal';
import { track } from '@/lib/events/client';
import type { BrowserEventName } from '@/lib/events/browserEvents';
import {
    catalogueChips,
    catalogueTiles,
    STARTING_POINT_QUERY,
    type SearchCatalogue,
} from '@/lib/search/catalogue';
import {
    dataSearchHref,
    handoffArrival,
    moveBackHref,
    routingOffFor,
    type EditKind,
    type SearchSource,
} from '@/lib/search/searchEvents';
import { ROUTE_TO_STUDIO } from '@/lib/search/studioHandoff';
import { guestPromptsSeen, type RouteStayTrigger } from '@/lib/search/studioRoute';
import { useDataSearchV2 } from '@/lib/search/v2/useDataSearchV2';
import type { RunFailure } from '@/lib/search/v2/run';
import type { ViewAction } from '@/lib/search/v2/view';
import { guestOutOfPrompts } from '@/lib/studio/promptAllowance';
import { uuid } from '@/lib/uuid';

const subscribeStorage = (listener: () => void) => {
    window.addEventListener('storage', listener);

    return () => window.removeEventListener('storage', listener);
};

const routingOffHere = (query: string): boolean =>
    routingOffFor(new URLSearchParams(window.location.search), query);

const failureText = (failure: RunFailure | null): string =>
    failure?.kind === 'problem'
        ? (failure.problem.detail ?? failure.problem.title ?? 'The search failed.')
        : 'The search could not be completed. Try again.';

/**
 * The search page on the v2 answer (route 4), chosen by data/page.tsx while
 * V2_SEARCH_ENABLED is on. It takes DataSearch's props and markup: the idle
 * prompt, the interpretation skeleton while the parts stream, each part
 * with its menus, preview and Why rows, the callouts and candidate cards,
 * a declined answer's callout, and the failed state. The Studio route
 * offers Studio or moves to it as DataSearch does, with the trace id of
 * route 4's `accepted` event. Shares, downloads, version links and edit
 * permalinks stay on DataSearch.
 */
const DataSearchV2 = ({
    catalogue,
    guest,
    studioRouting,
    studioSeed,
}: {
    catalogue: SearchCatalogue | null;
    guest: boolean;
    studioRouting: boolean;
    studioSeed: boolean;
    versions?: boolean;
}) => {
    const router = useRouter();
    const searchParams = useSearchParams();
    const guestUsed = useSyncExternalStore(
        subscribeStorage,
        () => guestPromptsSeen({ guest, storage: () => window.localStorage }),
        () => 0,
    );
    const search = useDataSearchV2({
        studioRouting,
        studioSeed,
        guestOutOfPrompts: guestOutOfPrompts({ guest, used: guestUsed }),
        navigate: (href) => router.push(href, { transitionTypes: [ROUTE_TO_STUDIO] }),
        track: (name, props, page) => track(name as BrowserEventName, props, page),
        page: () => location.pathname,
        newId: uuid,
    });
    const { phase, query, move, offerRoute } = search;

    const [promptEpoch, setPromptEpoch] = useState(0);
    const [draft, setDraft] = useState('');
    const sectionRef = useReveal<HTMLElement>(12, [phase, promptEpoch]);

    // `?q=` runs once per value: the question this page last ran or wrote.
    const startedRef = useRef<string | null>(null);

    // Writes the question's URL, marked as run so the `?q=` effect leaves it.
    const writeQuery = (text: string) => {
        startedRef.current = text;
        window.history.replaceState(
            null,
            '',
            dataSearchHref({ query: text, routingOff: routingOffHere(text) }),
        );
    };

    const submit = (text: string, source: SearchSource) => {
        search.submit(text, source, { routingOff: routingOffHere(text) });
        writeQuery(text);
    };

    // An ask with a question of its own puts that question in the URL.
    const act = (index: number, action: ViewAction, editKind: EditKind) => {
        if (action.kind === 'ask' && 'question' in action.request) {
            writeQuery(action.request.question);
        }

        search.act(index, action, editKind);
    };

    // The homepage's `via` is read and stripped.
    const submitRef = useRef(submit);
    useEffect(() => {
        submitRef.current = submit;
    });
    useEffect(() => {
        const q = searchParams.get('q');

        if (!q || startedRef.current === q) return;

        startedRef.current = q;

        const { source, href } = handoffArrival(searchParams);

        if (href) window.history.replaceState(null, '', href);

        submitRef.current(q, source);
    }, [searchParams]);
    // An unmount aborts the run, so a mount after it runs `?q=` again: Strict
    // Mode's rehearsal of the unmount, then its second mount.
    useEffect(
        () => () => {
            startedRef.current = null;
        },
        [],
    );

    const startNew = useCallback(() => {
        search.reset();
        startedRef.current = null;
        setDraft('');
        setPromptEpoch((epoch) => epoch + 1);
        window.history.replaceState(null, '', '/data');
    }, [search]);
    const startNewRef = useRef(startNew);
    useEffect(() => {
        startNewRef.current = startNew;
    });

    // Get Data in the header navigates to a bare /data, which leaves this
    // page mounted. A query string going from something to nothing is that
    // navigation, and the page starts new. The page's own writes that clear
    // the URL reset first, so the phase is idle by the time they show here.
    const prevSearchRef = useRef(searchParams.toString());
    useEffect(() => {
        const current = searchParams.toString();
        const left = prevSearchRef.current;

        prevSearchRef.current = current;

        if (current === '' && left !== '' && (phase !== 'idle' || search.startingPoint)) {
            startNewRef.current();
        }
    }, [searchParams, phase, search.startingPoint]);

    // The automatic move: once the answer is in, this history entry becomes
    // the question's `routing=off` URL (moveBackHref), so Back lands on the
    // data search, and StudioMove's hold arms once `searchParams` shows the
    // rewrite.
    const answeredMove = move === 'auto' && phase === 'answered';
    const rewritten = routingOffFor(searchParams, query);
    useEffect(() => {
        if (answeredMove && !rewritten) {
            window.history.replaceState(null, '', moveBackHref(query));
        }
    }, [answeredMove, rewritten, query]);
    const moveArmed = answeredMove && rewritten;

    const stay = (trigger: RouteStayTrigger) => {
        if (search.stay(trigger)) {
            window.history.replaceState(null, '', dataSearchHref({ query, routingOff: true }));
        }
    };
    const stayOnEscape = useEffectEvent(() => stay('escape'));
    useEffect(() => {
        if (move !== 'auto') return;

        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') stayOnEscape();
        };

        document.addEventListener('keydown', onKey, true);

        return () => document.removeEventListener('keydown', onKey, true);
    }, [move]);

    const typing = draft.trim().length > 0;
    const tiles = catalogueTiles(catalogue, 'publishers');
    const interpreted = search.stream.interpretation?.parts ?? [];
    const declined = search.declined;
    const studioOffered = offerRoute !== null;
    const onStudio = studioOffered || !studioSeed ? undefined : search.studioClick;
    const severalParts = search.parts.length > 1;

    return (
        <section ref={sectionRef} className={styles.section} data-nav-dark="true">
            {phase === 'idle' && !search.startingPoint && (
                <div className={styles.idle} data-typing={typing || undefined}>
                    <div className={styles.idlePrompt}>
                        <p className={styles.queryLabel} aria-hidden={!typing}>
                            Your Query
                        </p>
                        <DataPrompt
                            key={promptEpoch}
                            suggestions={catalogueChips(catalogue)}
                            suggestionsHidden={typing}
                            onSubmit={submit}
                            onChange={setDraft}
                        />
                        {typing && (
                            <div className={styles.idleActions}>
                                <Button variant="outline" onClick={startNew}>
                                    Start New
                                </Button>
                            </div>
                        )}
                    </div>
                    {!typing && (
                        <div className={styles.idleBottom} data-reveal-group="trigger">
                            <div className={styles.buildBox} data-reveal style={revealIndex(0)}>
                                <h2 className={styles.buildTitle}>Build a Dataset</h2>
                                <p className={styles.buildText}>
                                    Describe the data you need, tune the parameters, and export a
                                    structured dataset from the DFO knowledge graph.
                                </p>
                            </div>
                            {tiles.length > 0 && <StatTiles stats={tiles} />}
                        </div>
                    )}
                </div>
            )}

            {search.startingPoint && (
                <div className={styles.result}>
                    <div className={classNames(styles.hero, styles.heroBare)}>
                        <div className={styles.heroMain}>
                            <p className={styles.eyebrow}>Your Query</p>
                            <h1 className={styles.query}>{query}</h1>
                            <SearchAnswer
                                answer={{ kind: 'catalogue', scope: { place: null } }}
                                catalogue={catalogue}
                                onRun={(text) => submit(text, 'example')}
                                onStartNew={startNew}
                                onShowCatalogue={() => submit(STARTING_POINT_QUERY, 'catalogue')}
                                onStudio={studioSeed ? search.studioClick : undefined}
                            />
                        </div>
                    </div>
                </div>
            )}

            {phase === 'failed' && (
                <div className={styles.result}>
                    <div className={classNames(styles.hero, styles.heroBare)}>
                        <div className={styles.heroMain}>
                            <p className={styles.eyebrow}>Your Query</p>
                            <h1 className={styles.query}>{query}</h1>
                            <p className={styles.errorLine}>{failureText(search.failure)}</p>
                            <div className={styles.actions}>
                                <Button variant="outline" onClick={search.retry}>
                                    Retry
                                </Button>
                                <Button variant="outline" onClick={startNew}>
                                    Start New
                                </Button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {(phase === 'interpreting' || phase === 'interpreted' || phase === 'answered') && (
                <div className={styles.result}>
                    <div className={classNames(styles.hero, styles.heroBare)}>
                        <div className={styles.heroMain}>
                            <p className={styles.eyebrow}>
                                {search.parts.some(({ part }) => part.status === 'definite')
                                    ? 'Your Dataset'
                                    : 'Your Query'}
                            </p>
                            <h1 className={styles.query}>{query}</h1>

                            {move === 'auto' ? (
                                <StudioMove
                                    armed={moveArmed}
                                    onStart={() => {}}
                                    onElapsed={search.moveToStudio}
                                    onStay={() => stay('button')}
                                />
                            ) : (
                                search.stayed && (
                                    <StudioOffer
                                        onStudio={search.studioClick}
                                        inPlace
                                        focusOnMount={search.stayed.trigger === 'button'}
                                    />
                                )
                            )}

                            {move !== 'auto' && search.parts.length === 0 && !declined && (
                                <>
                                    <p className={styles.stepsLine} aria-live="polite">
                                        Resolving
                                        {interpreted.length > 1 &&
                                            ` — ${search.stream.progress} of ${interpreted.length} parts`}
                                        …
                                    </p>
                                    {interpreted.length > 1 && (
                                        <ul className={styles.departures} aria-hidden="true">
                                            {interpreted.map((part) => (
                                                <li key={part.index}>{part.question}</li>
                                            ))}
                                        </ul>
                                    )}
                                </>
                            )}

                            {move !== 'auto' &&
                                search.parts.map(({ index, part }) => (
                                    <PartView
                                        key={index}
                                        part={part}
                                        prefix={severalParts ? (part.question ?? null) : null}
                                        action={search.actions[index]}
                                        preview={
                                            part.status === 'definite'
                                                ? search.previews[part.dataset.id]
                                                : undefined
                                        }
                                        onAct={(action, editKind) => act(index, action, editKind)}
                                        onPickReading={(card) => search.pickReading(index, card)}
                                        onStudio={onStudio}
                                    />
                                ))}

                            {move !== 'auto' && declined && (
                                <RefusalCallout
                                    callout={declined}
                                    onAct={(action, editKind) => {
                                        // A declined answer has no part to
                                        // change: a dataset is asked anew.
                                        if (action.kind === 'dataset') {
                                            act(
                                                0,
                                                {
                                                    kind: 'ask',
                                                    request: { base: action.dataset },
                                                },
                                                editKind,
                                            );
                                        } else if (action.kind === 'ask') {
                                            act(0, action, editKind);
                                        }
                                    }}
                                    onStudio={onStudio}
                                />
                            )}

                            {studioOffered && !search.stayed && move !== 'auto' && (
                                <StudioOffer
                                    onStudio={search.studioClick}
                                    onData={
                                        move === 'out_of_prompts'
                                            ? () => stay('out_of_prompts')
                                            : undefined
                                    }
                                />
                            )}

                            {phase === 'answered' && move !== 'auto' && (
                                <div className={styles.actions}>
                                    <Button variant="outline" onClick={startNew}>
                                        Start New
                                    </Button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </section>
    );
};

export default DataSearchV2;
