/**
 * The merge of a definite part's trailing stream events into its spec. The
 * `observations`, `facet_options` and `headline` entries ride trailing SSE
 * events, so the response's spec holds none of them or an earlier value.
 */

import type { SearchEvent } from './searchClient.ts';
import type { FacetOptionsEntry, PartSpec, SpecHeadline, SpecObservations } from './types.ts';
import { observationsWithdrawn } from './withdrawn.ts';

/** One spec's streamed observations with the headline that came in the same event. They replace each
 *  other whole, so a later read of the spec drops an earlier headline override. */
export type StreamedObservations = {
    observations: SpecObservations;
    headline: SpecHeadline | null;
};

/** `streamed` with the `observations` event recorded under its spec, replacing the spec's earlier
 *  entry: the event's headline when it has one, otherwise none. */
export function withStreamedObservations(
    streamed: Record<string, StreamedObservations>,
    event: SearchEvent,
): Record<string, StreamedObservations> {
    if (event.kind !== 'observations') {
        return streamed;
    }

    return {
        ...streamed,
        [event.spec_id]: { observations: event.observations, headline: event.headline ?? null },
    };
}

/** A definite part's spec, with the trailing SSE-only observations, facet and headline entries
 *  folded in: the same merge every definite part needs, factored out so N parts hydrate
 *  identically. `snapshot` marks a part whose pinned rows are, or are about to be, laid over the
 *  live read. A live read that reports the data withdrawn stands, so the part reads as withdrawn;
 *  the preview table takes its captured rows from `HydratedPart.captured` (previewPart). */
export function hydrateDefiniteSpec(
    spec: PartSpec,
    streamedBySpec: Record<string, StreamedObservations>,
    facetsBySpec: Record<string, Record<string, FacetOptionsEntry>>,
    frozen?: SpecObservations,
    snapshot = false,
): PartSpec {
    const streamedObs = streamedBySpec[spec.spec_id];
    const live = spec.observations ?? streamedObs?.observations ?? null;
    const withdrawn = observationsWithdrawn(live);
    // Streamed facet entries override the response's (empty on SSE) by
    // axis; a buffered body's inline entries survive untouched.
    const streamed = facetsBySpec[spec.spec_id] ?? {};
    const inline = (spec.facet_options ?? []).filter((entry) => !(entry.axis in streamed));

    return {
        ...spec,
        // A snapshot share's captured bytes win over whatever the live
        // replay streams for the same spec, unless the replay says the data
        // was withdrawn.
        observations: withdrawn ? live : (frozen ?? live),
        facet_options: [...inline, ...Object.values(streamed)],
        // The headline states a live read's year. A snapshot's pinned rows
        // carry no headline of their own, so it states none, while the rows
        // are pending as well as once they land, rather than the live read's
        // year beside rows from another one. Otherwise the
        // streamed headline, which names the year the preview served when the
        // elected year held no row, wins over the response's.
        headline: withdrawn || snapshot || frozen ? null : (streamedObs?.headline ?? spec.headline),
    };
}
