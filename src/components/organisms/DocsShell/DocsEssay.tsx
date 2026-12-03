import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import type { ReactNode } from 'react';

import DocsLink from './DocsLink';
import DocsPageActions from './DocsPageActions';

import { ESSAYS_URL, essayDay, type Essay } from '@/lib/docs/source/essays';

/** The draft label beside an unfinished essay's date or title. */
export const DocsDraftMark = () => <span className="docs-draft">Draft</span>;

/** An essay's topics, each in a hairline box. */
export const DocsEssayTags = ({ tags }: { tags: string[] }) =>
    tags.map((tag) => (
        <span key={tag} className="docs-tag">
            {tag}
        </span>
    ));

/**
 * One essay of the Technical blog: a link back to the list, the eyebrow
 * (Essay, date, reading time), the title and lede, a byline row with the
 * author, the tags and the page actions, then the body in a 46rem column
 * with no outline.
 */
const DocsEssay = ({
    essay,
    body,
    markdownUrl,
    twinUrl,
}: {
    essay: Essay;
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
        <DocsLink href={ESSAYS_URL} className="docs-essay-back">
            <span aria-hidden="true">←</span> Technical blog
        </DocsLink>
        <p className="docs-eyebrow">
            Essay · <time dateTime={essay.day}>{essayDay(essay)}</time> · {essay.minutes} min read
            {essay.draft && <DocsDraftMark />}
        </p>
        <DocsTitle className="docs-essay-title">{essay.title}</DocsTitle>
        <DocsDescription className="docs-essay-lede">{essay.description}</DocsDescription>
        <div className="docs-essay-byline">
            <span>By {essay.author}</span>
            <DocsEssayTags tags={essay.tags} />
            <DocsPageActions markdownUrl={markdownUrl} twinUrl={twinUrl} title={essay.title} />
        </div>
        <DocsBody className="docs-essay-body">{body}</DocsBody>
    </DocsPage>
);

export default DocsEssay;
