import { DocsBody, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';

import DocsOpenApi from './DocsOpenApi';
import DocsPageActions from './DocsPageActions';

import { pageProps, pageTitle, type ApiReferencePage } from '@/lib/docs/reference/reference';
import { twinHref } from '@/lib/docs/source/twin';
import { SITE_ORIGIN } from '@/lib/site';

/**
 * DocsApiPage → one operation of the API reference in the Fumadocs page
 * frame: the title and the page actions for its Markdown twin, then the
 * operation as Fumadocs OpenAPI draws it (DocsOpenApi): method and path,
 * description, parameters, request body, responses with their examples, code
 * samples and the playground. The page carries only its own operation's part
 * of the document, with `origin` as its server (pageProps).
 */
const DocsApiPage = ({ page, origin }: { page: ApiReferencePage; origin: string }) => {
    const markdownUrl = twinHref(page.url.slice('/docs/'.length));
    const title = pageTitle(page);

    return (
        <DocsPage full tableOfContentPopover={{ enabled: false }}>
            <DocsTitle>{title}</DocsTitle>
            <DocsPageActions
                markdownUrl={markdownUrl}
                twinUrl={`${SITE_ORIGIN}${markdownUrl}`}
                title={title}
            />
            <DocsBody>
                <DocsOpenApi {...pageProps(page, origin)} />
            </DocsBody>
        </DocsPage>
    );
};

export default DocsApiPage;
