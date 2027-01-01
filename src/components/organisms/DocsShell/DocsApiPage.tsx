import { DocsBody, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';

import DocsOpenApi from './DocsOpenApi';
import DocsPageActions from './DocsPageActions';
import DocsPageFooter from './DocsPageFooter';

import { pageProps, pageTitle, type ApiReferencePage } from '@/lib/docs/reference/reference';
import { twinHref } from '@/lib/docs/source/twin';
import { SITE_ORIGIN } from '@/lib/site';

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
                <div className="docs-wide docs-api">
                    <DocsOpenApi {...pageProps(page, origin)} />
                </div>
            </DocsBody>
        </DocsPage>
    );
};

export default DocsApiPage;
