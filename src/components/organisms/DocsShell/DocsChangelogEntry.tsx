import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import type { ReactNode } from 'react';

import DocsLink from './DocsLink';
import DocsPageActions from './DocsPageActions';

import {
    CHANGELOG_URL,
    changelogDay,
    versionLabel,
    type ChangelogEntry,
    type ChangelogVersion,
} from '@/lib/docs/source/changelog';

/** The package versions an entry ships, each in a hairline box. */
export const DocsChangelogVersions = ({ versions }: { versions: ChangelogVersion[] }) =>
    versions.map((version) => (
        <span key={versionLabel(version)} className="docs-version">
            {version.name} <strong>{version.version}</strong>
        </span>
    ));

/**
 * One changelog entry: a link back to the changelog, the eyebrow (Changelog
 * and the date), the title and description, a row with the version labels
 * and the page actions, then the body in a 46rem column with no outline.
 */
const DocsChangelogEntry = ({
    entry,
    body,
    markdownUrl,
    twinUrl,
}: {
    entry: ChangelogEntry;
    body: ReactNode;
    markdownUrl: string;
    twinUrl: string;
}) => (
    <DocsPage
        tableOfContent={{ enabled: false }}
        tableOfContentPopover={{ enabled: false }}
        breadcrumb={{ enabled: false }}
        footer={{ enabled: false }}
        className="docs-essay"
    >
        <DocsLink href={CHANGELOG_URL} className="docs-essay-back">
            <span aria-hidden="true">←</span> Changelog
        </DocsLink>
        <p className="docs-eyebrow">
            Changelog · <time dateTime={entry.day}>{changelogDay(entry)}</time>
        </p>
        <DocsTitle className="docs-essay-title">{entry.title}</DocsTitle>
        <DocsDescription className="docs-essay-lede">{entry.description}</DocsDescription>
        <div className="docs-essay-byline">
            <DocsChangelogVersions versions={entry.versions} />
            <DocsPageActions markdownUrl={markdownUrl} twinUrl={twinUrl} title={entry.title} />
        </div>
        <DocsBody className="docs-essay-body">{body}</DocsBody>
    </DocsPage>
);

export default DocsChangelogEntry;
