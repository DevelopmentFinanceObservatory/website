import { DocsBody, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

import DocsApiIndex from '@/components/organisms/DocsShell/DocsApiIndex';
import DocsApiPage from '@/components/organisms/DocsShell/DocsApiPage';
import DocsPageActions from '@/components/organisms/DocsShell/DocsPageActions';
import DocsPageFooter from '@/components/organisms/DocsShell/DocsPageFooter';
import DocsShell from '@/components/organisms/DocsShell/DocsShell';
import { requestHost } from '@/lib/apiKeys/sameOrigin';
import { asRecord } from '@/lib/asRecord';
import { docsLayout } from '@/lib/docs/layout/current';
import { docsNavTree } from '@/lib/docs/layout/navTree';
import {
    API_REFERENCE_DESCRIPTION,
    API_REFERENCE_PATH,
    API_REFERENCE_TITLE,
    apiReferenceServed,
    pageTitle,
    type ApiReference,
} from '@/lib/docs/reference/reference';
import { apiReference, requiredApiReference } from '@/lib/docs/reference/served';
import { docsCorpus } from '@/lib/docs/source/source';
import { twinHref } from '@/lib/docs/source/twin';
import { SITE_ORIGIN } from '@/lib/site';

type ApiPageProps = { params: Promise<{ slug?: string[] }> };

// The API reference (src/lib/docs/reference): at /docs/reference/api the
// index of every surface and its operations, and below it one page per
// operation of the API document dfo-apis serves now. Fumadocs docs layout
// only, and only while the reference is served (apiReferenceServed): the
// classic layout has no reference pages, so they answer 404 there, as they
// do everywhere while DOCS_API_REFERENCE is not `on`. While no reference can be built a page answers 500
// (requiredApiReference); a slug the built reference lacks is a 404. One
// optional catch-all serves both, so the index keeps its Markdown twin
// (src/lib/proxy/markdownAccept's APP_DOCS_ROUTES lists routes without one).
export const dynamic = 'force-dynamic';

const INDEX_TWIN = twinHref(API_REFERENCE_PATH);

// The origin the reader asked for, which the code samples and the
// playground call: the first X-Forwarded-Proto entry, else http for a local
// host and https for any other.
const requestOrigin = async (): Promise<string> => {
    const incoming = await headers();
    const host = requestHost(incoming) ?? 'localhost';
    const proto =
        incoming.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
        (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) ? 'http' : 'https');

    return `${proto}://${host}`;
};

export const generateMetadata = async ({ params }: ApiPageProps): Promise<Metadata> => {
    const slug = (await params).slug ?? [];

    if ((await docsLayout()) !== 'fumadocs' || !apiReferenceServed(process.env)) {
        return {};
    }

    if (slug.length === 0) {
        return {
            title: `${API_REFERENCE_TITLE} — DFO Docs`,
            description: API_REFERENCE_DESCRIPTION,
            alternates: { types: { 'text/markdown': INDEX_TWIN } },
        };
    }

    const page = (await apiReference())?.source.getPage(slug);

    if (!page) {
        return {};
    }

    return {
        title: `${pageTitle(page)} — API reference — DFO Docs`,
        description: page.data.description,
        alternates: { types: { 'text/markdown': `${page.url}.md` } },
    };
};

// Each tag's description by tag name: a surface is its operations' first tag.
const tagDescriptions = (document: ApiReference['document']): Record<string, string> => {
    const tags = Array.isArray(document.tags) ? document.tags : [];

    return Object.fromEntries(
        tags.flatMap((tag) => {
            const record = asRecord(tag);
            const name = record?.name;
            const description = record?.description;

            return typeof name === 'string' && typeof description === 'string'
                ? [[name, description.trim()]]
                : [];
        }),
    );
};

const ApiIndex = ({ reference }: { reference: ApiReference }) => (
    <DocsPage
        tableOfContent={{ enabled: false }}
        tableOfContentPopover={{ enabled: false }}
        breadcrumb={{ className: 'max-md:hidden' }}
        slots={{ footer: DocsPageFooter }}
    >
        <DocsPageActions
            markdownUrl={INDEX_TWIN}
            twinUrl={`${SITE_ORIGIN}${INDEX_TWIN}`}
            title={API_REFERENCE_TITLE}
            lead={<DocsTitle>{API_REFERENCE_TITLE}</DocsTitle>}
        />
        <DocsBody>
            <p>
                {API_REFERENCE_DESCRIPTION} The OpenAPI document is at{' '}
                <a href="/openapi.json">/openapi.json</a>.
            </p>
            <DocsApiIndex
                surfaces={reference.surfaces}
                descriptions={tagDescriptions(reference.document)}
            />
        </DocsBody>
    </DocsPage>
);

const ApiReferencePage = async ({ params }: ApiPageProps) => {
    if ((await docsLayout()) !== 'fumadocs' || !apiReferenceServed(process.env)) {
        notFound();
    }

    const slug = (await params).slug ?? [];
    const reference = await requiredApiReference();
    const nav = docsNavTree(await docsCorpus(), reference.folder);

    if (slug.length === 0) {
        return (
            <DocsShell nav={nav}>
                <ApiIndex reference={reference} />
            </DocsShell>
        );
    }

    const page = reference.source.getPage(slug);

    if (!page) {
        notFound();
    }

    return (
        <DocsShell nav={nav}>
            <DocsApiPage page={page} origin={await requestOrigin()} />
        </DocsShell>
    );
};

export default ApiReferencePage;
