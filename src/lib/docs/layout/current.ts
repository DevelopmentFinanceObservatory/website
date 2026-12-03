import 'server-only';

import { cookies } from 'next/headers';

import { DOCS_LAYOUT_COOKIE, docsFlagOf, docsLayoutFor, type DocsLayoutName } from './flag';

/** The layout this request's docs page renders: DOCS_FUMADOCS, read per
 *  request, and the `docs_layout` cookie (docsLayoutFor). */
export const docsLayout = async (): Promise<DocsLayoutName> =>
    docsLayoutFor(
        docsFlagOf(process.env.DOCS_FUMADOCS),
        (await cookies()).get(DOCS_LAYOUT_COOKIE)?.value,
    );
