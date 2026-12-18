import { Fragment } from 'react';

import type { Span } from '@/lib/cms/content';

/** A run's text with each line break the editor set (Shift+Enter) drawn. */
const lines = (text: string) =>
    text.split('\n').flatMap((line, index) => (index === 0 ? [line] : [<br key={index} />, line]));

/** Runs of text from the CMS. A linked run to another website opens in a
 *  new tab, and a run of the contact email opens a mail draft. */
const CmsText = ({ spans }: { spans: Span[] }) => (
    <>
        {spans.map((span, index) => {
            const text = span.strong ? <strong>{lines(span.text)}</strong> : lines(span.text);

            if (!span.href) {
                return <Fragment key={index}>{text}</Fragment>;
            }

            return span.href.startsWith('mailto:') ? (
                <a key={index} href={span.href}>
                    {text}
                </a>
            ) : (
                <a key={index} href={span.href} target="_blank" rel="noopener noreferrer">
                    {text}
                </a>
            );
        })}
    </>
);

export default CmsText;
