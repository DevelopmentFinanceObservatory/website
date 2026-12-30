/**
 * The download sheet's choices and words: the format, bundle and extra
 * columns a viewer picks, the Download button's label and accessible name,
 * and the line on what the file already holds.
 *
 * This module has no DOM dependency, so `node --test` can import it directly.
 */

import { type DatasetFormat } from './searchClient.ts';
import { type OperationProgress, operationProgressText } from './operationProgress.ts';

export type DownloadChoices = {
    format: DatasetFormat;
    bundle: boolean;
    // Enrichment tokens ({column}_{field}).
    enrichment: string[];
};

export const DEFAULT_DOWNLOAD_CHOICES: DownloadChoices = {
    format: 'csv',
    bundle: true,
    enrichment: [],
};

type ButtonChoices = { formatLabel: string; bundleOffered: boolean; bundle: boolean };

/** True when the file that arrives is the bundle's zip. */
const arrivesZipped = ({ bundleOffered, bundle }: ButtonChoices): boolean =>
    bundleOffered && bundle;

/**
 * The Download button's label: the progress or "Preparing…" while a download
 * runs, otherwise "Download <format label>", with " (zip)" while the bundle
 * is offered and on, since the file that arrives is a zip.
 */
export const downloadButtonLabel = ({
    downloading,
    progress,
    ...choices
}: ButtonChoices & {
    downloading: boolean;
    progress: OperationProgress | null;
}): string => {
    if (downloading) {
        return progress ? operationProgressText(progress) : 'Preparing…';
    }

    return `Download ${choices.formatLabel}${arrivesZipped(choices) ? ' (zip)' : ''}`;
};

/** The Download button's accessible name for the data called `name`:
 *  "Download CSV of <name>", with " as a zip" while the bundle is on. */
export const downloadAriaLabel = ({ name, ...choices }: ButtonChoices & { name: string }): string =>
    `Download ${choices.formatLabel} of ${name}${arrivesZipped(choices) ? ' as a zip' : ''}`;

/** One extra column as the dialog shows it: the token it posts, a plain name,
 *  and a detail line with an example and the entities it leaves blank. */
export type ExtraColumn = { token: string; name: string; detail: string | null };

export type EnrichmentGroup = {
    column: string;
    heading: string;
    // The heading in lower case ("provider"), for the in-file note.
    singular: string;
    // Whether the long layout already writes the column's names, and the
    // kinds it writes for the column in words ("official, private or a
    // total"), null when it writes none.
    named: boolean;
    kinds: string | null;
    entries: ExtraColumn[];
};

/** What the long layout already writes for the roles that offer extras, so
 *  the viewer sees why names and kinds are not on the list: "The file already
 *  names each provider and says what kind each is, such as official, private
 *  or a total". Each role's kinds are its own, and roles that share them share
 *  one clause: "names each provider and recipient, and says what kind each
 *  provider is, such as …, and what kind each recipient is, such as …". Null
 *  when it writes neither. */
export const inFileNote = (groups: readonly EnrichmentGroup[]): string | null => {
    const list = (roles: string[]) =>
        new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(roles);
    const named = groups.filter((group) => group.named).map((group) => group.singular);
    // The roles under each kinds text, in wire order.
    const byKinds = new Map<string, EnrichmentGroup[]>();

    for (const group of groups) {
        if (group.kinds !== null) {
            byKinds.set(group.kinds, [...(byKinds.get(group.kinds) ?? []), group]);
        }
    }

    const kinded = [...byKinds.values()].flat();

    if (kinded.length === 0) {
        return named.length ? `The file already names each ${list(named)}.` : null;
    }

    // Every named role has the same kinds, so one short clause covers them.
    if (
        byKinds.size === 1 &&
        kinded.length === named.length &&
        kinded.every((group) => group.named)
    ) {
        return `The file already names each ${list(named)} and says what kind each is, such as ${kinded[0]?.kinds}.`;
    }

    const kindClauses = [...byKinds].map(
        ([kinds, roles]) =>
            `what kind each ${list(roles.map((group) => group.singular))} is, such as ${kinds}`,
    );
    const says = `says ${kindClauses.join(', and ')}`;

    return named.length
        ? `The file already names each ${list(named)}, and ${says}.`
        : `The file already ${says}.`;
};
