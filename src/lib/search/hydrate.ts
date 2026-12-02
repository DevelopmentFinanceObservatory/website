/**
 * The merge of a definite part's trailing stream events into its spec. The
 * `observations`, `facet_options` and `headline` entries ride trailing SSE
 * events, so the response's spec holds none of them or an earlier value.
 */

import type { SearchEvent } from './searchClient.ts';
import type { FacetOptionsEntry, PartSpec, Spec, SpecObservations } from './types.ts';

/** The spec's headline as the observations event restates it. */
export type SpecHeadline = NonNullable<Spec['headline']>;

/** `headlines` with the headline an `observations` event carries recorded under its spec. An event
 *  without one leaves `headlines` as it is. */
export function withStreamedHeadline(
    headlines: Record<string, SpecHeadline>,
    event: SearchEvent,
): Record<string, SpecHeadline> {
    if (event.kind !== 'observations' || event.headline == null) {
        return headlines;
    }

    return { ...headlines, [event.spec_id]: event.headline };
}

/** A definite part's spec, with the trailing SSE-only observations, facet and headline entries
 *  folded in: the same merge every definite part needs, factored out so N parts hydrate
 *  identically. `snapshot` marks a part whose pinned rows are, or are about to be, laid over the
 *  live read. */
export function hydrateDefiniteSpec(
    spec: PartSpec,
    obsBySpec: Record<string, SpecObservations>,
    facetsBySpec: Record<string, Record<string, FacetOptionsEntry>>,
    headlineBySpec: Record<string, SpecHeadline>,
    frozen?: SpecObservations,
    snapshot = false,
): PartSpec {
    const live = spec.observations ?? obsBySpec[spec.spec_id] ?? null;
    // Streamed facet entries override the response's (empty on SSE) by
    // axis; a buffered body's inline entries survive untouched.
    const streamed = facetsBySpec[spec.spec_id] ?? {};
    const inline = (spec.facet_options ?? []).filter((entry) => !(entry.axis in streamed));

    return {
        ...spec,
        // A snapshot share's captured bytes win over whatever the live
        // replay streams for the same spec.
        observations: frozen ?? live,
        facet_options: [...inline, ...Object.values(streamed)],
        // The headline states a live read's year. A snapshot's pinned rows
        // carry no headline of their own, so it states none, while the rows
        // are pending as well as once they land, rather than the live read's
        // year beside rows from another one. Otherwise the
        // streamed headline, which names the year the preview served when the
        // elected year held no row, wins over the response's.
        headline: snapshot || frozen ? null : (headlineBySpec[spec.spec_id] ?? spec.headline),
    };
}
