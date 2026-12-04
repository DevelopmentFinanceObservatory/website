import { DocsBody, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';

import DocsOpenApi from './DocsOpenApi';
import DocsPageActions from './DocsPageActions';
import DocsPageFooter from './DocsPageFooter';

import { pageProps, pageTitle, type ApiReferencePage } from '@/lib/docs/reference/reference';
import { twinHref } from '@/lib/docs/source/twin';
import { SITE_ORIGIN } from '@/lib/site';

/**
 * DocsApiPage → one operation of the API reference in the Fumadocs page
 * frame: the title and the page actions for its Markdown twin, then the
 * operation as Fumadocs OpenAPI draws it (DocsOpenApi): the Try-it box,
 * description, parameters, request body, responses with their examples and
 * code samples; then the site's previous and next cards. The page carries
 * only its own operation's part of the document, with `origin` as its server
 * (pageProps).
 */
const DocsApiPage = ({ page, origin }: { page: ApiReferencePage; origin: string }) => {
    const markdownUrl = twinHref(page.url.slice('/docs/'.length));
    const title = pageTitle(page);

    return (
        <DocsPage
            full
            tableOfContentPopover={{ enabled: false }}
            breadcrumb={{ className: 'max-md:hidden' }}
            slots={{ footer: DocsPageFooter }}
        >
            <DocsPageActions
                markdownUrl={markdownUrl}
                twinUrl={`${SITE_ORIGIN}${markdownUrl}`}
                title={title}
                lead={<DocsTitle>{title}</DocsTitle>}
            />
            <DocsBody>
                {/* The operation runs to the article's width, so Fumadocs sets its
                    code samples beside the fields once the block is 56rem wide. */}
                <div className="docs-wide docs-api">
                    <DocsOpenApi {...pageProps(page, origin)} />
                </div>
            </DocsBody>
        </DocsPage>
    );
};

export default DocsApiPage;
