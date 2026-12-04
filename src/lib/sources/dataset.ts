/**
 * A source page's schema.org `Dataset` block. The block states the fields
 * the documentation types: the name, a description, the publisher as creator
 * and publisher, the licence, and the years and places covered. Each comes
 * from a field of the document, and an empty field leaves its property out.
 * `url` is the page of the catalogue Dataset the source belongs to. The
 * publisher's page, the data URLs, the attribution text and the import date
 * stay in the page's own text: the document leaves open which URL identifies
 * the dataset or is a file, Google reads Dataset.citation as a related
 * academic work, and `license.last_update` is the date DFO imported the data.
 *
 * No `@/` imports, so `node --test` can load it.
 */

import { DFO_ORGANIZATION, SITE_NAME, SITE_ORIGIN } from '../site.ts';
import {
    clip,
    DESCRIPTION_MAX,
    DESCRIPTION_MIN,
    httpUrl,
    type Licence,
    licenceOf,
} from '../structuredData.ts';

import type { SourceDoc } from './graph.ts';
import { sourcePath } from './url.ts';

type Organization = { '@type': 'Organization'; name: string };

export type SourceDataset = {
    '@context': 'https://schema.org';
    '@type': 'Dataset';
    name: string;
    description: string;
    url: string;
    creator?: Organization;
    publisher?: Organization;
    license?: Licence | string[];
    temporalCoverage?: string;
    spatialCoverage?: { '@type': 'Place'; name: string }[];
    includedInDataCatalog: {
        '@type': 'DataCatalog';
        name: string;
        url: string;
        publisher: typeof DFO_ORGANIZATION;
    };
};

// "1970-2033" or "2021": the forms the graph writes years covered in.
const YEARS = /^(\d{4})(?:\s*[-–]\s*(\d{4}))?$/;

// The graph joins several licence URLs in one field with commas, and a URL
// can hold a comma of its own, so a list splits only where the next URL
// starts.
const httpUrls = (value: string | null | undefined): string[] =>
    (value ?? '')
        .split(/,(?=\s*https?:)/i)
        .map((part) => httpUrl(part.trim()))
        .filter((url): url is string => !!url);

// An ISO 8601 interval for the years covered, or nothing for another form.
const temporalCoverageOf = (years: string | null): string | undefined => {
    const match = years?.trim().match(YEARS);

    if (match) {
        return match[2] && match[2] !== match[1] ? `${match[1]}/${match[2]}` : match[1];
    }
};

const licenceOfDoc = ({ license }: SourceDoc): Licence | string[] | undefined => {
    const urls = httpUrls(license.url);

    return urls.length > 1 ? urls : (urls[0] ?? licenceOf(license.type));
};

const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * The source's own description when it is long enough for a Dataset.
 * Otherwise a sentence built from its name, publisher and years covered,
 * followed by the short description when there is one. Either is clipped to
 * `DESCRIPTION_MAX`.
 */
const descriptionOf = (name: string, publisher: string | null, doc: SourceDoc): string => {
    const own = doc.details.description?.trim() ?? '';

    if (own.length >= DESCRIPTION_MIN) {
        return clip(own, DESCRIPTION_MAX);
    }

    const years = doc.scope_and_units.years_covered?.trim();
    const by = publisher && publisher !== name ? `, published by ${publisher}` : '';
    const sentences = [
        `${name}${by}${years ? `, covering ${years}` : ''}.`,
        ...(own ? [sentence(own)] : []),
        `A data source in the ${SITE_NAME} catalogue.`,
    ];

    return clip(sentences.join(' '), DESCRIPTION_MAX);
};

/**
 * The Dataset block of the source page for `datasetRef`, the page's
 * canonical reference (see `loadDatasetRef`). Null when there is no
 * reference, so the page states one identity or none, and when the document
 * has no name, which Google requires.
 */
export const sourceDataset = (datasetRef: string | null, doc: SourceDoc): SourceDataset | null => {
    const { details, scope_and_units: scope } = doc;
    const name = details.name_of_source?.trim();

    if (!datasetRef || !name) {
        return null;
    }

    // The publisher the page shows: the origin registry's name, else the graph's.
    const publisherName = (details.source?.label ?? details.publisher)?.trim() || null;
    const publisher: Organization | undefined = publisherName
        ? { '@type': 'Organization', name: publisherName }
        : undefined;

    return {
        '@context': 'https://schema.org',
        '@type': 'Dataset',
        name,
        description: descriptionOf(name, publisherName, doc),
        url: new URL(sourcePath(datasetRef), SITE_ORIGIN).href,
        creator: publisher,
        publisher,
        license: licenceOfDoc(doc),
        temporalCoverage: temporalCoverageOf(scope.years_covered),
        spatialCoverage: scope.countries.length
            ? scope.countries.map((country) => ({ '@type': 'Place', name: country }))
            : undefined,
        includedInDataCatalog: {
            '@type': 'DataCatalog',
            name: `${SITE_NAME} data sources`,
            url: new URL('/data/sources', SITE_ORIGIN).href,
            publisher: DFO_ORGANIZATION,
        },
    };
};
