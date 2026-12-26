/* eslint-disable @typescript-eslint/no-explicit-any -- the method fixture preserves the unnormalised wire response */
import { methodUnbound } from './method-unbound.ts';

/** The live measurementMethod options for "Kenya public and publicly
 *  guaranteed external debt service 2022 to 2030": a declared projection
 *  method and the ref-less option for the facets that declare none. */
export const LIVE_METHOD_OPTIONS = {
    axis: 'measurementMethod',
    truncated: false,
    source: 'observed',
    options: [
        { value: { ref: { ref: 'Estimated', label: 'estimated' }, value_kind: 'enum_value' } },
        { value: { value_kind: 'enum_value' } },
    ],
};

/** The unbound fixture's wire body with its method options replaced by
 *  `LIVE_METHOD_OPTIONS`, its series stating no method, and
 *  `identity.facets` set to `facets` when given (the engine echoes a
 *  posted binding back in the identity). */
export const noMethodBody = (facets?: Record<string, unknown>): any => {
    const body: any = structuredClone(methodUnbound);
    const spec = body.parts[0].spec;

    spec.resolved.facet_options = spec.resolved.facet_options.map((entry: any) =>
        entry.axis === 'measurementMethod' ? LIVE_METHOD_OPTIONS : entry,
    );
    for (const series of spec.resolved.observations.series) {
        delete series.facet.measurementMethod;
    }
    delete spec.resolved.facets.measurementMethod;
    if (facets) {
        spec.definition.identity.facets = facets;
    }

    return body;
};
