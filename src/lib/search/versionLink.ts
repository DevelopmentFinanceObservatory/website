/**
 * Version links: `/data?spec=<spec_id>&v=<content_version>` opens one stored
 * version of a dataset on the search page, read back like a snapshot share,
 * and `/data?spec=<spec_id>` alone opens the definition's latest data, like a
 * live share. Every downloaded bundle prints the first form. A definition
 * Search can replay opens through the share path (`openShare` in
 * useSearchRun), with the single reference built from a Datasets API
 * document instead of the share table: the version manifest
 * (`GET /api/datasets/{spec}/{cv}`) or, for the latest data, the write-free
 * options envelope (`GET /api/datasets/{spec}/options`). Both carry
 * `definition {spec_id, identity}`, and the resubmit posts the identity
 * alone. A pinned-StatVar version, which Search refuses to resubmit, opens
 * as its stored rows alone (`GET /api/datasets/{spec}/{cv}/observations`).
 *
 * This module has no DOM or path-alias dependency, so `node --test` imports
 * it directly.
 */

import type {
    ArtifactEntryModel,
    BaseIdentity,
    Manifest,
    OptionsEnvelope,
    RetentionModel,
} from '@developmentfinance/client/wire';

import { localShortDateText } from '../sources/updateDates.ts';
import type { OpenedSearchShare } from './searchClient.ts';
import type { SpecObservations } from './types.ts';

export type VersionLink = { specId: string; contentVersion: string | null };

export const SPEC_SHAPE = /^spec_[a-z0-9]+$/;
export const VERSION_SHAPE = /^cv_[a-z0-9]+$/;

/** The link `params` carry, or null when they carry none or a malformed one. */
export const parseVersionLink = (params: {
    get(name: string): string | null;
}): VersionLink | null => {
    const specId = params.get('spec');
    const contentVersion = params.get('v');

    if (!specId || !SPEC_SHAPE.test(specId)) {
        return null;
    }

    if (contentVersion !== null && !VERSION_SHAPE.test(contentVersion)) {
        return null;
    }

    return { specId, contentVersion };
};

export const versionLinkHref = ({ specId, contentVersion }: VersionLink): string =>
    contentVersion ? `/data?spec=${specId}&v=${contentVersion}` : `/data?spec=${specId}`;

/** The fields of a version manifest or options envelope this module reads; the envelope lists no
 *  artifacts, cites no sources and states no retention. */
export type VersionLinkDocument = Pick<OptionsEnvelope, 'content_version' | 'definition'> &
    Partial<Pick<Manifest, 'artifacts' | 'citation' | 'retention'>>;

/** A version's stored file, by the site route that redirects to its stable
 *  link; `format` is 'zip' for the bundle. */
export type VersionDownload = { href: string; format: string };

/** How long a version stays fetchable: for good once pinned, else until `heldUntil`, which can
 *  be in the past. */
export type VersionRetention = { pinned: true } | { pinned: false; heldUntil: string };

/**
 * The retention line of a version's snapshot note, read in the reader's local date format like
 * the "data as of" date. A past `heldUntil` reads as past; null when the date cannot be read.
 */
export const retentionText = (retention: VersionRetention, now: Date): string | null => {
    if (retention.pinned) {
        return 'Kept indefinitely';
    }

    const heldUntil = new Date(retention.heldUntil);

    if (Number.isNaN(heldUntil.getTime())) {
        return null;
    }

    return heldUntil < now ? 'Past its keep date' : `Kept until ${localShortDateText(heldUntil)}`;
};

/** One table part per distinct StatVar of a stored version's rows, in the order they first
 *  appear, each labelled by its StatVar. */
export const statVarParts = (
    specId: string,
    observations: SpecObservations,
): {
    index: number;
    variableText: string;
    spec: { spec_id: string; observations: SpecObservations };
}[] => {
    const byRef = new Map<string, { label: string; series: SpecObservations['series'] }>();

    for (const series of observations.series) {
        const { ref, label } = series.stat_var;
        const group = byRef.get(ref) ?? { label: label || ref, series: [] };

        group.series.push(series);
        byRef.set(ref, group);
    }

    return [...byRef.values()].map(({ label, series }, index) => ({
        index,
        variableText: label,
        spec: {
            spec_id: specId,
            // The part's own count, so the table's total sums to the version's.
            observations: {
                ...observations,
                series,
                total_obs: series.reduce((sum, one) => sum + one.total_obs, 0),
            },
        },
    }));
};

/** The heading of a stored version: its StatVar's label, or up to three joined, then a count of
 *  the rest. */
export const statVarHeading = (labels: string[]): string => {
    const shown = labels.slice(0, 3);
    const more = labels.length - shown.length;

    if (more > 0) {
        return `${shown.join(', ')}, and ${more} more`;
    }

    return shown.length > 2
        ? `${shown.slice(0, -1).join(', ')}, and ${shown.at(-1)}`
        : shown.join(' and ');
};

/** A version shown from its stored rows alone, with no Search replay. */
export type StoredVersion = {
    link: { specId: string; contentVersion: string };
    /** When the version's earliest artifact was stored; null when no artifact says. */
    createdAt: string | null;
    /** The labels of the sources it cites. */
    sources: string[];
    download: VersionDownload | null;
    retention: VersionRetention | null;
};

export type VersionLinkOutcome =
    | { kind: 'opened'; shared: OpenedSearchShare; retention: VersionRetention | null }
    // A version of a definition Search cannot replay.
    | { kind: 'stored'; version: StoredVersion }
    // The latest data of a definition Search cannot replay: only a stored
    // version holds rows to show without Search.
    | { kind: 'unreplayable' };

// A definition that pins its StatVars (Datasets' statvar_set and
// source_codes inputs) names no measure family, and Search refuses to
// resubmit it.
const isPinnedKind = (identity: BaseIdentity): boolean => identity.shape.kind === 'stat_var';

/** The retention a version document states; null for the options envelope and for an unpinned
 *  version that names no date. */
const retentionOf = (retention: RetentionModel | null | undefined): VersionRetention | null => {
    if (retention?.pinned) {
        return { pinned: true };
    }

    return retention?.held_until ? { pinned: false, heldUntil: retention.held_until } : null;
};

/** When a version was stored: its earliest artifact's time. */
const storedAtOf = (document: VersionLinkDocument): string | undefined =>
    (document.artifacts ?? [])
        .map((artifact) => artifact.created_at)
        .filter((at): at is string => typeof at === 'string')
        .toSorted()[0];

const sourcesOf = (document: VersionLinkDocument): string[] =>
    (document.citation?.sources ?? [])
        .map((source) => source.label)
        .filter((label) => label !== '');

/** The format a listed file was rendered in, or null for a rendering with none, such as the
 *  series statistics. */
const formatOf = ({ rendering }: Pick<ArtifactEntryModel, 'rendering'>): string | null =>
    typeof rendering.format === 'string' && rendering.format ? rendering.format : null;

/** The canonical frame a version manifest lists: the API's internal storage
 *  form, which the site offers in no download format. */
export const isCanonicalFrame = (artifact: Pick<ArtifactEntryModel, 'rendering'>): boolean =>
    formatOf(artifact) === 'frame';

/**
 * The version's file to offer, by its stable link, with its digest for a pin:
 * the bundle, else its first data file. A statistics rendering carries no
 * format and the canonical frame is no download format, so neither is ever
 * offered. `/api/version-download` and `/s/<id>/download` redirect to it.
 */
export const storedDownload = (document: {
    artifacts?: ArtifactEntryModel[];
}): { url: string; format: string; digest: string } | null => {
    const files = (document.artifacts ?? []).flatMap((artifact) => {
        const format = formatOf(artifact);

        return artifact.url && format && !isCanonicalFrame(artifact)
            ? [
                  {
                      url: artifact.url,
                      format,
                      digest: artifact.artifact_digest,
                      bundle: artifact.rendering.bundle === true,
                  },
              ]
            : [];
    });
    const bundle = files.find((file) => file.bundle);
    const file = bundle ?? files[0];

    return file
        ? { url: file.url, format: bundle ? 'zip' : file.format, digest: file.digest }
        : null;
};

export const versionDownloadHref = ({ specId, contentVersion }: VersionLink): string =>
    `/api/version-download/${specId}/${contentVersion}`;

/**
 * What a link opens as. A replayable definition opens as a share: one
 * reference, frozen at the link's version or live without one. A version is
 * dated by its earliest stored artifact and named by its sources; the
 * options envelope carries no citation, so a latest-data link is named
 * "Dataset". The seed is null when the trace lists no StatVars, as older and
 * truncated traces do. A pinned-StatVar definition never reaches Search: a
 * version of one opens as its stored rows (`stored`), and its latest data is
 * `unreplayable`. Null when the document carries no definition identity.
 */
export const outcomeFromDocument = (
    link: VersionLink,
    document: VersionLinkDocument,
): VersionLinkOutcome | null => {
    // The wire types the identity as an open object; the definition holds a BaseIdentity.
    const identity = document.definition?.identity as BaseIdentity | undefined;

    if (!identity) {
        return null;
    }

    const specId = document.definition.spec_id;
    const storedAt = storedAtOf(document);
    const sources = sourcesOf(document);
    const retention = retentionOf(document.retention);

    if (isPinnedKind(identity)) {
        if (!link.contentVersion) {
            return { kind: 'unreplayable' };
        }

        const stored = storedDownload(document);

        return {
            kind: 'stored',
            version: {
                link: { specId, contentVersion: link.contentVersion },
                createdAt: storedAt ?? null,
                sources,
                download: stored && { href: versionDownloadHref(link), format: stored.format },
                retention,
            },
        };
    }

    const shared: OpenedSearchShare = {
        id: specId,
        mode: link.contentVersion ? 'snapshot' : 'live',
        // No question behind a link: the page heads it with the resolved
        // sentence.
        query: '',
        createdAt: storedAt ?? new Date().toISOString(),
        refs: [
            {
                partIndex: 0,
                // `dataset_resubmit` refuses an empty variable_text.
                variableText: sources.join(', ') || 'Dataset',
                specId,
                identity,
                // A dataset document holds the definition alone.
                entityGroups: null,
                operations: [],
                assumptions: null,
                contentVersion: link.contentVersion,
            },
        ],
        link,
    };

    return { kind: 'opened', shared, retention };
};
