import { Fragment } from 'react';

import type { Span } from '@/lib/cms/content';

/** Runs of text from the CMS. A linked run leads to another website, so it
 *  opens in a new tab. */
const CmsText = ({ spans }: { spans: Span[] }) => (
    <>
        {spans.map((span, index) =>
            span.href ? (
                <a key={index} href={span.href} target="_blank" rel="noopener noreferrer">
                    {span.text}
                </a>
            ) : (
                <Fragment key={index}>{span.text}</Fragment>
            ),
        )}
    </>
);

export default CmsText;
