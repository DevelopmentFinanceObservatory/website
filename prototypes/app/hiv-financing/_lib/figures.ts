// Every figure the page shows from DFO, as the build reads them (../_components/HivPage.tsx):
// the aid figures from the aid, loan and Global Fund reads, the names the page prints from the
// aid read's labels, and the UNAIDS figures for each country the aid figures keep. The datasets
// come from _data/refs.json, read at DFO's latest versions.
import type { HivData, UnaidsFigures } from '../_data/types.ts';

import {
    AID_READS,
    aidFromRows,
    aidNames,
    aidTables,
    type AidRead,
    type AidRow,
    PRICE_BASE,
    YEARS,
} from './aid.ts';
import { unaidsByCountry, UnaidsRowsError } from './unaids.ts';

import { type LeftOutCode, type LiveSource, type Ref, sourceOf } from '#lib/liveRead.ts';
import { recordOf } from '#lib/record.ts';

/** The page's figures: the aid figures, and each kept country's UNAIDS figures by ISO code. */
export type HivFigures = {
    data: HivData;
    unaids: Readonly<Record<string, UnaidsFigures>>;
};

/** Each read's key in refs.json: an aid read or a UNAIDS read. */
export type HivKey = AidRead | 'plhiv' | 'art' | 'deaths';

const HIV_KEYS: readonly HivKey[] = [...AID_READS, 'plhiv', 'art', 'deaths'];

type Refs = Readonly<Record<string, Ref>>;

/**
 * The warnings of rows left out the page allows for. DFO's sums by type of finance hold under half
 * of the combinations of provider, recipient and year, since most providers give most recipients
 * nothing. The UN source gives no people living with HIV or treatment coverage for Greece,
 * Slovenia and, on some builds, Western Sahara, none of which receives HIV aid.
 */
const EXPECTED: Partial<Record<HivKey, readonly LeftOutCode[]>> = {
    'aid/by-finance': ['combinations_missing'],
    plhiv: ['un_system_unavailable'],
    art: ['un_system_unavailable'],
};

/** The page's reads of `refs`, refs.json's `data`. */
export const hivSources = (refs: Refs): Record<HivKey, LiveSource> =>
    recordOf(HIV_KEYS, (key) => sourceOf(refs, key, EXPECTED[key]));

/** The places the definition of the deaths read names.
 *  @throws When it names none. */
const deathsPlaces = ({ deaths }: Refs): ReadonlySet<unknown> => {
    const roles = deaths?.definition.roles;
    const places = typeof roles === 'object' && roles !== null && 'place' in roles && roles.place;

    if (!Array.isArray(places) || places.length === 0) {
        throw new Error('refs.json: deaths names no place in its definition');
    }

    return new Set(places);
};

/**
 * The page's figures from the rows of every read of `refs`. The names come from the aid read's
 * labels (`aidNames`), the aid figures from the sums of the aid reads (`aidTables`,
 * `aidFromRows`), and the UNAIDS figures for the countries the aid figures keep
 * (`unaidsByCountry`).
 *
 * @throws {AidRowsError} As `aidNames`, `aidTables` and `aidFromRows`.
 * @throws {UnaidsRowsError} As `unaidsByCountry`, or `unaids_place_not_read` when the deaths read
 *   names no such place as a country the page keeps, whose deaths would show as missing.
 */
export const hivFromRows = (
    refs: Refs,
    rows: Readonly<Record<HivKey, readonly AidRow[]>>,
): HivFigures => {
    const names = aidNames(rows.aid);
    const data = aidFromRows(aidTables(rows, { priceBase: PRICE_BASE }), {
        years: YEARS,
        priceBase: PRICE_BASE,
        names,
    });
    const places = deathsPlaces(refs);
    const outside = data.countries.filter(({ iso3 }) => !places.has(`country/${iso3}`));

    if (outside.length > 0) {
        throw new UnaidsRowsError(
            'unaids_place_not_read',
            `the deaths read names no ${outside.map(({ iso3 }) => iso3).join(', ')}`,
        );
    }

    const unaids = unaidsByCountry(
        data.countries.map(({ iso3 }) => iso3),
        { plhiv: rows.plhiv, art: rows.art, deaths: rows.deaths },
        data.years,
    );

    return { data, unaids };
};
