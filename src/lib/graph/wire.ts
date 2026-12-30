/**
 * The source documents of the Graph API that the Sources pages read, with the members the site
 * reads. `/v2` serves the same bodies inside its nodes, where the contract, and so
 * `@developmentfinance/client/wire`, leaves them open objects.
 */

import type { DataCommonsRef, GraphRef } from '../search/v1Wire.ts';

export type DatasetEntry = {
    ref: string;
    label: string;
    provenances: GraphRef[];
    description: string | null;
    license_type: string | null;
    update_cadence: string | null;
    years_covered: string | null;
    source_url: string | null;
};

export type SourceCatalogueEntry = {
    source: GraphRef;
    data_commons: DataCommonsRef;
    datasets: DatasetEntry[];
    exclusions: object[];
};

export type SourceCatalogue = {
    sources: SourceCatalogueEntry[];
};

type UsageEntry = {
    documentation_url: string | null;
    code: string | null;
};

export type VersionHistoryEntry = {
    date: string;
    title: string;
    changes: {
        kind: 'added' | 'changed' | 'deprecated' | 'removed' | 'fixed' | 'security' | (string & {});
        note: string;
    }[];
};

export type DocumentErrorEntry = object;

export type SourceDocumentation = {
    details: {
        name_of_source: string | null;
        publisher: string | null;
        source: GraphRef | null;
        data_commons: DataCommonsRef | null;
        description: string | null;
        source_url: string | null;
        source_data_url: string | null;
        citation: string | null;
    };
    license: {
        type: string | null;
        url: string | null;
        update_cadence: string | null;
        last_update: string | null;
        next_expected_update: string | null;
    };
    scope_and_units: {
        countries: string[];
        years_covered: string | null;
        granularity: string | null;
        currencies: string[];
    };
    methodology: { description: string | null };
    data_notes: string[];
    usage: { api_access: UsageEntry | null; python: UsageEntry | null };
    transformation_log: { transformation: string; description: string }[];
    version_history: VersionHistoryEntry[];
    gaps: string[];
    document_errors: DocumentErrorEntry[];
};
