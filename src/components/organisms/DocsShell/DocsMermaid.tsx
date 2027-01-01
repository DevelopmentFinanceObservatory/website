'use client';

import { useEffect, useId, useState } from 'react';

import styles from './DocsMermaid.module.scss';

/** Mermaid measures the text it lays out, so drawing on the server would mean running Chromium. The
 *  library is imported only once a diagram is on the page. Until it has drawn, and when it cannot,
 *  the source stays as a code block, so that broken syntax shows as a mistake on the page. */
const DocsMermaid = ({ source }: { source: string }) => {
    const [svg, setSvg] = useState('');
    // Mermaid puts the id on the <svg> and on every marker it defines, and two diagrams sharing an
    // id share their arrowheads. React's id has punctuation that is not valid in the `#id`
    // selectors mermaid writes, so only the word characters stay.
    const id = `mermaid-${useId().replace(/\W/g, '')}`;

    useEffect(() => {
        let live = true;

        void (async () => {
            const { default: mermaid } = await import('mermaid');

            mermaid.initialize({
                startOnLoad: false,
                securityLevel: 'strict',
                fontFamily: 'var(--font-outfit), sans-serif',
                theme: 'base',
                themeVariables: {
                    background: '#f7f7ee',
                    primaryColor: '#ffffff',
                    primaryBorderColor: '#e0e0c7',
                    primaryTextColor: '#484842',
                    lineColor: '#5e5e52',
                    secondaryColor: '#ececdb',
                    tertiaryColor: '#f7f7ee',
                    fontSize: '14px',
                },
            });

            try {
                const drawn = await mermaid.render(id, source);

                if (live) {
                    setSvg(drawn.svg);
                }
            } catch {
                // Left as the source block below.
            }
        })();

        return () => {
            live = false;
        };
    }, [id, source]);

    if (!svg) {
        return (
            <figure className={styles.code}>
                <pre>
                    <code>{source}</code>
                </pre>
            </figure>
        );
    }

    return (
        <figure
            className={styles.diagram}
            // Mermaid's output, from markdown we ship, with the library's `strict` sanitiser over
            // the labels.
            dangerouslySetInnerHTML={{ __html: svg }}
        />
    );
};

export default DocsMermaid;
