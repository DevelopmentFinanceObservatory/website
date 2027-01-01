'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo } from 'react';

import styles from './Sources.module.scss';
import { SOURCE_SWATCHES } from './sourcesData';

import SourceLink from '@/components/atoms/SourceLink/SourceLink';
import FilterChips from '@/components/molecules/FilterChips/FilterChips';
import PageFade from '@/components/molecules/PageFade/PageFade';
import PageHero from '@/components/molecules/PageHero/PageHero';
import SourceSearch from '@/components/organisms/SourceSearch/SourceSearch';
import { revealIndex, useReveal } from '@/hooks/useReveal';
import { useUrlParam } from '@/hooks/useUrlParam';
import type { SourceCard } from '@/lib/sources/graph';
import {
    filterCards,
    legacyFilter,
    parsePublishers,
    parseQuery,
    parseVia,
    type Provenance,
    provenanceGroups,
    publisherOptions,
    serializePublishers,
    summaryLine,
    togglePublisher,
} from '@/lib/sources/search';

const serializeQuery = (q: string) => (q.trim() ? q : null);
const serializeVia = (via: Provenance | null) => via;

/** Data → Sources, from one server-side read of the source catalogue (`lib/sources/graph.ts`). Many
 *  of the graph's Datasets have a name and a publisher and nothing else, so a card shows only what
 *  its row declares. The filters (`lib/sources/search.ts`) are all in the URL. */
const Sources = ({ sources }: { sources: SourceCard[] }) => {
    const sectionRef = useReveal<HTMLElement>();

    const groups = provenanceGroups(sources).map((group, index) => ({
        ...group,
        color: SOURCE_SWATCHES[index % SOURCE_SWATCHES.length]!,
    }));

    // A `?filter=` link, a list of Data Commons ids and publisher dcids, fills the filters it
    // names, unless the URL has that filter itself. Read through Next's params so that the server
    // render and the hydration agree.
    const params = useSearchParams();
    const legacy = useMemo(() => legacyFilter(params.get('filter'), sources), [params, sources]);

    // On arrival the link's filter becomes the page's params and `?filter=` leaves the URL, so that
    // a choice the reader clears later stays cleared.
    useEffect(() => {
        const url = new URL(window.location.href);
        const filter = legacyFilter(url.searchParams.get('filter'), sources);

        if (!url.searchParams.has('filter')) {
            return;
        }

        url.searchParams.delete('filter');

        if (filter.via && !url.searchParams.has('via')) {
            url.searchParams.set('via', filter.via);
        }

        const publisher = filter.publishers && serializePublishers(filter.publishers);

        if (publisher && !url.searchParams.has('publisher')) {
            url.searchParams.set('publisher', publisher);
        }

        window.history.replaceState(null, '', url);
    }, [sources]);

    const [q, setQ] = useUrlParam(
        'q',
        useCallback((raw: string | null) => parseQuery(raw ?? legacy.q ?? null), [legacy]),
        serializeQuery,
    );
    const [via, setVia] = useUrlParam(
        'via',
        useCallback(
            (raw: string | null) => parseVia(raw ?? legacy.via ?? null, sources),
            [legacy, sources],
        ),
        serializeVia,
        { history: 'push' },
    );
    const [publishers, setPublishers] = useUrlParam(
        'publisher',
        useCallback(
            (raw: string | null) =>
                raw === null && legacy.publishers
                    ? [...legacy.publishers]
                    : parsePublishers(raw, sources),
            [legacy, sources],
        ),
        serializePublishers,
        { history: 'push' },
    );

    const visible = filterCards(sources, { q, via, publishers });
    // Each chip counts the cards the search box leaves it, so the count is what picking the chip
    // would show.
    const searched = filterCards(sources, { q, via: null, publishers });
    const counts = Object.fromEntries(
        groups.map((group) => [
            group.id,
            searched.filter((source) => source.dataCommons.id === group.id).length,
        ]),
    );
    const colorOf = (id: Provenance) => groups.find((group) => group.id === id)?.color;
    // Offers what the chosen provenance has, so a row's count is what picking it shows. A pick the
    // text or the chip would hide leads the list, so that each can be unticked.
    const offered = publisherOptions(
        via ? sources.filter((source) => source.dataCommons.id === via) : sources,
        q,
        publishers,
    );

    return (
        <section ref={sectionRef} className={styles.section}>
            <PageHero tone="dark" boxMinHeight={260}>
                <h1 className={styles.title} data-reveal="text">
                    Sources
                    <span className={styles.count}>{String(sources.length).padStart(2, '0')}</span>
                </h1>
                <p className={styles.lead} data-reveal="text" style={revealIndex(1)}>
                    Where the data comes from, how it was processed, and what you should know before
                    using it.
                </p>
                <p className={styles.filtersLabel} data-reveal="text" style={revealIndex(2)}>
                    Filters
                </p>
                <div className={styles.controls} data-reveal style={revealIndex(3)}>
                    <SourceSearch
                        value={q}
                        onChange={setQ}
                        options={offered}
                        selected={publishers}
                        onToggle={(name) => setPublishers(togglePublisher(publishers, name))}
                        onClearSelected={() => setPublishers([])}
                    />
                    {/* A source has exactly one provenance, so stacking chips would widen the list
                        where a filter is read as narrowing it. */}
                    <FilterChips
                        groups={groups}
                        counts={counts}
                        selected={via ? [via] : []}
                        onChange={(next) => setVia(next[0] ?? null)}
                        mode="single"
                    />
                </div>
                {/* Filled only with a filter on: with none, the chips' counts
                    already say the split. */}
                <p className={styles.summary} aria-live="polite">
                    {q.trim() !== '' || via || publishers.length > 0
                        ? summaryLine(
                              visible,
                              publishers.length > 0,
                              groups.find((group) => group.id === via)?.label ?? null,
                          )
                        : null}
                </p>
            </PageHero>

            {/* Keyed on the picks, so that a new pick replays the cards' entrance and typing in the
                field does not. */}
            <ul className={styles.grid} key={`${via ?? 'all'}:${publishers.join('|')}`}>
                {visible.map((source, index) => (
                    <li key={source.id} className={styles.card} style={revealIndex(index)}>
                        <SourceLink
                            dcid={source.id}
                            className={styles.cardLink}
                            aria-label={source.title}
                        />
                        <h2 className={styles.cardTitle}>
                            <span
                                className={styles.swatch}
                                style={{ backgroundColor: colorOf(source.dataCommons.id) }}
                                aria-hidden="true"
                            />
                            {source.title}
                        </h2>
                        {source.origin && <p className={styles.org}>{source.origin}</p>}
                        {source.description && (
                            <p className={styles.description}>{source.description}</p>
                        )}
                        {source.chips.length > 0 && (
                            <dl className={styles.facts}>
                                {source.chips.map((chip) => (
                                    <div key={chip.kind} className={styles.fact}>
                                        <dt>{CHIP_LABELS[chip.kind]}</dt>
                                        <dd>
                                            {chip.href ? (
                                                <a
                                                    href={chip.href}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className={styles.factLink}
                                                >
                                                    {chip.label}
                                                </a>
                                            ) : (
                                                chip.label
                                            )}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        )}
                    </li>
                ))}
            </ul>

            <PageFade />
        </section>
    );
};

const CHIP_LABELS: Record<SourceCard['chips'][number]['kind'], string> = {
    licence: 'License',
    currency: 'Update Cadence',
    coverage: 'Years Covered',
    scripts: 'Processing',
};

export default Sources;
