/**
 * `dfo` is the Observatory's own imports, `base` Data Commons by Google and `un_system` the UN
 * System Data Commons.
 */

import type { DataCommonsRef } from './search/types.ts';

/** Null for the Observatory's own data and for a provenance the origin catalogue does not list. */
export const viaLabel = (dataCommons: DataCommonsRef | null | undefined): string | null =>
    dataCommons?.label && dataCommons.id !== 'dfo' ? `via ${dataCommons.label}` : null;

/**
 * The origin alone when the title already names the publisher. A UN agency provenance is both its
 * Source and its Dataset.
 */
export const originLine = (
    titleRef: string | null | undefined,
    publisher: { ref?: string | null; label?: string | null } | null | undefined,
    dataCommons: DataCommonsRef | null | undefined,
    title?: string | null,
): string | null => {
    const same = (a?: string | null, b?: string | null) =>
        !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
    const named = (!!titleRef && publisher?.ref === titleRef) || same(publisher?.label, title);

    return (
        [named ? null : publisher?.label, viaLabel(dataCommons)].filter(Boolean).join(' ') || null
    );
};

export const provenanceName = (dataCommons: DataCommonsRef): string =>
    dataCommons.id === 'dfo' ? 'DFO' : dataCommons.label;

export const sourceOriginLine = (
    titleRef: string | null | undefined,
    publisher: { ref?: string | null; label?: string | null } | null | undefined,
    dataCommons: DataCommonsRef | null | undefined,
    title?: string | null,
): string | null => {
    const line = originLine(titleRef, publisher, dataCommons, title);

    return dataCommons?.id === 'dfo' ? [line, 'via DFO'].filter(Boolean).join(' ') : line;
};

export const refreshedByLabel = (dataCommons: DataCommonsRef | null | undefined): string =>
    dataCommons?.label ? `Last refreshed by ${provenanceName(dataCommons)}` : 'Last refreshed';
