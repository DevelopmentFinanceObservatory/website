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
import type { CreateSearchShare } from './SearchShare';
import SearchShareModal from './SearchShareModal';
import StudioOffer from './StudioOffer';
import {
    PartView,
    type PartPlace,
    RefusalCallout,
    SearchCatalogueContext,
    SearchGuestContext,
} from './v2/PartView';
import partStyles from './v2/AnswerParts.module.scss';
import SearchHint from './v2/SearchHint';
import { OpenedLinkView } from './v2/VersionPanel';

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
import { problemText } from '@/lib/search/problemText';
import { ROUTE_TO_STUDIO } from '@/lib/search/studioHandoff';
import { guestPromptsSeen, type RouteStayTrigger } from '@/lib/search/studioRoute';
import { useDataSearchV2 } from '@/lib/search/v2/useDataSearchV2';
import { AUTO_PREVIEW_ROWS } from '@/lib/search/v2/datasets';
import { canRetry, type RunFailure } from '@/lib/search/v2/run';
import type { ViewAction } from '@/lib/search/v2/view';
import {
    openLinkOf,
    postVersionShare,
    sharedVersionParts,
    versionShareBody,
} from '@/lib/search/v2/versionOpen';
import { savedEditNotices, savedEditPart } from '@/lib/search/v2/warnings';
import { isWithdrawn } from '@/lib/search/withdrawn';
import { guestOutOfPrompts } from '@/lib/studio/promptAllowance';
import { writeSeeds } from '@/lib/studio/seedStore';
import { uuid } from '@/lib/uuid';

const subscribeStorage = (listener: () => void) => {
    window.addEventListener('storage', listener);

    return () => window.removeEventListener('storage', listener);
};

const routingOffHere = (query: string): boolean =>
    routingOffFor(new URLSearchParams(window.location.search), query);

const failureText = (failure: RunFailure | null, guest: boolean): string =>
    failure?.kind === 'problem'
        ? problemText(failure.problem, { fallback: 'The search failed.', guest })
        : 'The search could not be completed. Try again.';

/**
 * The search page on the v2 answer (route 4), chosen by data/page.tsx while
 * V2_SEARCH_ENABLED is on. It takes DataSearch's props and markup: the idle
 * prompt, the interpretation skeleton while the parts stream, each part
 * with its menus, panel, notes and rows, the callouts and candidate cards,
 * a declined answer's callout, and the failed state. The Studio route
 * offers Studio or moves to it as DataSearch does, with the trace id of
 * route 4's `accepted` event. Every data read is on the `/v2` version path
 * (src/lib/search/v2/versionOpen): a definite part downloads its dataset's
 * latest version's files and copies its permalink (DatasetPanel), the
 * answer shares its parts' datasets and versions, and a share, a version
 * link or a dataset permalink opens as its versions' facts (OpenedLinkView).
 * An edited permalink (`s`) restores its saved edits through the site.
 */
const DataSearchV2 = ({
    catalogue,
    guest,
    guestPrompts,
    studioRouting,
    studioSeed,
    startNewOnServer = false,
}: {
    catalogue: SearchCatalogue | null;
    guest: boolean;
    guestPrompts: number;
    studioRouting: boolean;
    studioSeed: boolean;
    versions?: boolean;
    startNewOnServer?: boolean;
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
        guestOutOfPrompts: guestOutOfPrompts({
            guest,
            used: guestUsed,
            allowance: guestPrompts,
        }),
        navigate: (href) => router.push(href, { transitionTypes: [ROUTE_TO_STUDIO] }),
        track: (name, props, page) => track(name as BrowserEventName, props, page),
        page: () => location.pathname,
        newId: uuid,
        storeSeeds: (seeds) => writeSeeds(() => window.sessionStorage, seeds),
    });
    const { phase, query, move, offerRoute } = search;

    const [promptEpoch, setPromptEpoch] = useState(0);
    const [shareOpen, setShareOpen] = useState(false);
    const link = openLinkOf(searchParams);
    const editedLinks = searchParams.getAll('s');
    const editedLink =
        link || editedLinks.length === 0 ? null : editedLinks.length === 1 ? editedLinks[0]! : '';
    const displayQuery = query || (editedLink !== null ? 'Edited search link' : '');
    const openedLink = link && phase === 'idle' ? link : null;
    const linkKey = openedLink ? searchParams.toString() : '';
    const [draft, setDraft] = useState('');
    const sectionRef = useReveal<HTMLElement>(12, [phase, promptEpoch]);

    // Remember the URL input this page last ran or wrote.
    const startedRef = useRef<string | null>(null);

    // Writes the question's URL, marked as run so the `?q=` effect leaves it.
    const writeQuery = (text: string) => {
        startedRef.current = `q:${text}`;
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
    const actedRef = useRef<number | null>(null);
    const act = (index: number, action: ViewAction, editKind: EditKind) => {
        if (action.kind === 'ask' && action.request.question !== undefined) {
            writeQuery(action.request.question);
        }

        actedRef.current = index;
        search.act(index, action, editKind);
    };

    // An edit can replace the control that made it, which drops the keyboard
    // focus to the body. It goes to the part the edit answered, or to the page
    // where the edit asks a new question.
    useEffect(() => {
        const index = actedRef.current;
        const section = sectionRef.current;

        if (index === null || search.actions[index]?.phase === 'loading') return;

        actedRef.current = null;

        if (document.activeElement === document.body) {
            const target = section?.querySelector<HTMLElement>(`[data-part="${index}"]`) ?? section;

            target?.focus({ preventScroll: true });
        }
    }, [phase, search.parts, search.actions, sectionRef]);

    // The homepage's `via` is read and stripped.
    const submitRef = useRef(submit);
    useEffect(() => {
        submitRef.current = submit;
    });
    const restoreLink = useEffectEvent((link: string) => search.restore(link));
    useEffect(() => {
        if (editedLink !== null) {
            const key = `s:${editedLink}`;

            if (startedRef.current !== key) {
                startedRef.current = key;
                restoreLink(editedLink);
            }

            return;
        }

        if (searchParams.has('s')) return;

        const q = searchParams.get('q');

        if (!q || startedRef.current === `q:${q}`) return;

        startedRef.current = `q:${q}`;

        const { source, href } = handoffArrival(searchParams);

        if (href) window.history.replaceState(null, '', href);

        submitRef.current(q, source);
    }, [editedLink, searchParams]);

    // An unmount aborts the run, so a mount after it runs `?q=` again: Strict
    // Mode's rehearsal of the unmount, then its second mount.
    useEffect(
        () => () => {
            startedRef.current = null;
        },
        [],
    );

    // Reading a dataset's rows builds its version, so the page reads by itself
    // only what is small, and only for an answer that stays on this page.
    const unread =
        phase === 'answered' && move !== 'auto'
            ? search.parts.flatMap(({ part }) =>
                  part.status === 'definite' &&
                  !isWithdrawn(part) &&
                  !search.previews[part.dataset.id] &&
                  (part.coverage?.rows ?? Infinity) <= AUTO_PREVIEW_ROWS
                      ? [part.dataset.id]
                      : [],
              )
            : [];
    const readRows = useEffectEvent(() => unread.forEach((dataset) => search.preview(dataset)));
    const unreadKey = unread.join();
    useEffect(() => {
        if (unreadKey) readRows();
    }, [unreadKey]);

    const startNew = useCallback(() => {
        // The saved link can use v2 even while bare /data serves the v1 editor.
        if (startNewOnServer) {
            window.location.replace('/data');
            return;
        }

        search.reset();
        startedRef.current = null;
        setDraft('');
        setPromptEpoch((epoch) => epoch + 1);
        window.history.replaceState(null, '', '/data');
    }, [search, startNewOnServer]);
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

    // The automatic move: once `interpretation` gives the route (autoMove),
    // before any part arrives, this history entry becomes the question's
    // `routing=off` URL (moveBackHref), so Back lands on the data search, and
    // StudioMove's hold arms once `searchParams` shows the rewrite.
    const autoMove = search.autoMove;
    const rewritten = routingOffFor(searchParams, query);
    useEffect(() => {
        if (autoMove && !rewritten) {
            window.history.replaceState(null, '', moveBackHref(query));
        }
    }, [autoMove, rewritten, query]);
    const moveArmed = autoMove && rewritten;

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
    // An answer whose data was all withdrawn is not handed to Studio. Until
    // it is whole, a part still to come may hold data.
    const allWithdrawn =
        phase === 'answered' &&
        search.parts.length > 0 &&
        search.parts.every(({ part }) => isWithdrawn(part));
    const studioCard = studioOffered && !allWithdrawn;
    const onStudio = studioOffered || !studioSeed ? undefined : search.studioClick;
    const severalParts =
        Math.max(search.parts.length, phase === 'answered' ? 0 : interpreted.length) > 1;
    const held = search.parts.flatMap(({ part }) =>
        part.status === 'definite' && !isWithdrawn(part) ? [part] : [],
    );
    const place: PartPlace =
        held.length === 0 || move === 'auto' ? 'inline' : severalParts ? 'several' : 'only';
    const spent =
        search.failure?.kind === 'problem' && search.failure.problem.code === 'allowance_exhausted';
    const savedAnswerNotices = [...savedEditNotices(search.answer?.warnings)].filter(
        ([index]) =>
            !search.parts.some(({ part }) =>
                part.warnings?.some((warning) => savedEditPart(warning) === index),
            ),
    );

    // Share: the definite parts on screen and the versions their previews
    // were drawn from (src/lib/search/versionShare).
    const sharedParts = sharedVersionParts(search.parts, search.previews);
    const createShare: CreateSearchShare = async (mode) => {
        const result = await postVersionShare(versionShareBody(mode, query, sharedParts));

        return 'id' in result
            ? {
                  ...result,
                  datasets: sharedParts.map((part) => ({
                      partIndex: part.partIndex,
                      specId: part.dataset,
                      label: part.question ?? query,
                      contentVersion: part.version,
                  })),
              }
            : result;
    };

    const eyebrow = held.length > 0 ? 'Your Dataset' : 'Your Query';
    const answered = phase === 'answered' && move !== 'auto';
    const share = answered && sharedParts.length > 0 ? () => setShareOpen(true) : undefined;
    // A definite answer hands its datasets to Studio, as the v1 panel's Studio
    // button does; a route that offers Studio shows its own card instead.
    const studio = share && onStudio;
    const startNewButton = answered && (
        <Button variant="outline" onClick={startNew}>
            Start New
        </Button>
    );

    const notices = (
        <>
            {move !== 'auto' &&
                savedAnswerNotices.map(([index, text]) => (
                    <p key={index} className={styles.stepsLine} role="status">
                        {text}
                    </p>
                ))}
            {move === 'auto' ? (
                <StudioMove
                    armed={moveArmed}
                    onStart={() => {}}
                    onElapsed={search.moveToStudio}
                    onStay={() => stay('button')}
                />
            ) : (
                search.stayed &&
                studioCard && (
                    <StudioOffer
                        onStudio={search.studioClick}
                        inPlace
                        focusOnMount={search.stayed.trigger === 'button'}
                    />
                )
            )}
        </>
    );

    const offer = studioCard && !search.stayed && move !== 'auto' && (
        <StudioOffer
            onStudio={search.studioClick}
            onData={move === 'out_of_prompts' ? () => stay('out_of_prompts') : undefined}
        />
    );

    const parts =
        move !== 'auto' &&
        search.parts.map(({ index, part }) => (
            <PartView
                key={index}
                index={index}
                part={part}
                place={place}
                prefix={severalParts ? (part.question ?? null) : null}
                {...(place === 'only' && {
                    lead: (
                        <>
                            <p className={styles.eyebrow}>{eyebrow}</p>
                            {notices}
                            <SearchHint />
                        </>
                    ),
                    actions: startNewButton,
                    after: offer,
                    onShare: share,
                    onPanelStudio: studio,
                })}
                action={search.actions[index]}
                preview={part.status === 'definite' ? search.previews[part.dataset.id] : undefined}
                options={search.options}
                onPreview={search.preview}
                onAct={(action, editKind) => act(index, action, editKind)}
                onPickReading={(card) => {
                    actedRef.current = index;
                    search.pickReading(index, card);
                }}
                onStudio={onStudio}
            />
        ));

    const closing = (
        <>
            {move !== 'auto' && declined && (
                <RefusalCallout
                    callout={declined}
                    onAct={(action, editKind) => act(0, action, editKind)}
                    onStudio={onStudio}
                />
            )}
            {offer}
            {answered && (
                <div className={styles.actions}>
                    {share && (
                        <Button variant="outline" onClick={share}>
                            Share
                        </Button>
                    )}
                    {studio && (
                        <Button variant="outline" onClick={studio}>
                            Studio
                        </Button>
                    )}
                    {startNewButton}
                </div>
            )}
        </>
    );

    return (
        <SearchGuestContext value={guest}>
            <SearchCatalogueContext value={catalogue}>
                <section
                    ref={sectionRef}
                    className={classNames(styles.section, partStyles.answer)}
                    tabIndex={-1}
                    data-nav-dark="true"
                >
                    {openedLink && (
                        <div className={styles.result}>
                            <div className={classNames(styles.hero, styles.heroBare)}>
                                <div className={styles.heroMain}>
                                    <p className={styles.eyebrow}>Your Dataset</p>
                                    <OpenedLinkView key={linkKey} link={openedLink} />
                                    <div className={styles.actions}>
                                        <Button variant="outline" onClick={startNew}>
                                            Start New
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {phase === 'idle' && !search.startingPoint && !link && (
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
                                    <div
                                        className={styles.buildBox}
                                        data-reveal
                                        style={revealIndex(0)}
                                    >
                                        <h2 className={styles.buildTitle}>Build a Dataset</h2>
                                        <p className={styles.buildText}>
                                            Describe the data you need, tune the parameters, and
                                            export a structured dataset from the DFO knowledge
                                            graph.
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
                                    <h1 className={styles.query}>{displayQuery}</h1>
                                    <SearchAnswer
                                        answer={{ kind: 'catalogue', scope: { place: null } }}
                                        catalogue={catalogue}
                                        apiVersion={2}
                                        onRun={(text) => submit(text, 'example')}
                                        onStartNew={startNew}
                                        onShowCatalogue={() =>
                                            submit(STARTING_POINT_QUERY, 'catalogue')
                                        }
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
                                    <h1 className={styles.query}>{displayQuery}</h1>
                                    <p className={styles.errorLine}>
                                        {failureText(search.failure, guest)}
                                    </p>
                                    <div className={styles.actions}>
                                        {(!search.failure || canRetry(search.failure)) && (
                                            <Button variant="outline" onClick={search.retry}>
                                                Retry
                                            </Button>
                                        )}
                                        {guest && spent && (
                                            <Button
                                                variant="outline"
                                                href={`/login?next=${encodeURIComponent(`/data?q=${encodeURIComponent(query)}`)}`}
                                            >
                                                Sign in
                                            </Button>
                                        )}
                                        <Button variant="outline" onClick={startNew}>
                                            Start New
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {(phase === 'interpreting' ||
                        phase === 'interpreted' ||
                        phase === 'answered') && (
                        <div className={styles.result}>
                            {place === 'only' ? (
                                parts
                            ) : (
                                <>
                                    <div className={classNames(styles.hero, styles.heroBare)}>
                                        <div className={styles.heroMain}>
                                            <p className={styles.eyebrow}>{eyebrow}</p>
                                            <h1 className={styles.query}>{displayQuery}</h1>
                                            {notices}
                                            {move !== 'auto' &&
                                                search.parts.length === 0 &&
                                                !declined && (
                                                    <>
                                                        <p
                                                            className={styles.stepsLine}
                                                            aria-live="polite"
                                                        >
                                                            Resolving
                                                            {interpreted.length > 1 &&
                                                                ` — ${search.stream.progress} of ${interpreted.length} parts`}
                                                            …
                                                        </p>
                                                        {interpreted.length > 1 && (
                                                            <ul
                                                                className={styles.departures}
                                                                aria-hidden="true"
                                                            >
                                                                {interpreted.map((part) => (
                                                                    <li key={part.index}>
                                                                        {part.question}
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        )}
                                                    </>
                                                )}
                                            {place === 'inline' && (
                                                <>
                                                    {parts}
                                                    {closing}
                                                </>
                                            )}
                                        </div>
                                    </div>
                                    {place === 'several' && (
                                        <>
                                            {parts}
                                            <div className={partStyles.closing}>{closing}</div>
                                        </>
                                    )}
                                </>
                            )}
                        </div>
                    )}

                    {shareOpen && (
                        <SearchShareModal
                            open={shareOpen}
                            onOpenChange={setShareOpen}
                            createShare={createShare}
                        />
                    )}
                </section>
            </SearchCatalogueContext>
        </SearchGuestContext>
    );
};

export default DataSearchV2;
