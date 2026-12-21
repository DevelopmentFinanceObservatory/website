import { perspectiveCookieName } from '@sanity/preview-url-secret/constants';
import { cookies } from 'next/headers';
import { Suspense } from 'react';

import { loadDraft } from '@/lib/cms/loader';

import styles from './DraftPreview.module.scss';
import VisualEditing from './VisualEditing';

/**
 * The bar a page shows in draft mode, from the root layout: that the page
 * shows drafts, each document whose draft fails a check and is left out, with
 * the field and the reason, and a button that leaves draft mode. It also loads Sanity's overlay, which lets an editor click a text to
 * open its field.
 */
const DraftPreview = async () => {
    const { refused, unread } = await loadDraft();
    const perspective = (await cookies()).get(perspectiveCookieName)?.value ?? 'drafts';

    return (
        <>
            <aside className={styles.bar} aria-label="Draft preview">
                <p className={styles.title}>
                    {unread
                        ? 'Draft preview: Sanity did not answer, so the page shows the published copy.'
                        : 'Draft preview'}
                </p>
                {refused.length > 0 && (
                    <ul className={styles.refused}>
                        {refused.map(({ document, field, reason }) => (
                            <li key={`${document} ${field}`}>
                                The page leaves out the draft of {document}: {field} is {reason}.
                            </li>
                        ))}
                    </ul>
                )}
                <form action="/api/cms/preview/exit" method="post">
                    <button className={styles.leave} type="submit">
                        Leave preview
                    </button>
                </form>
            </aside>
            {/* useSearchParams in VisualEditing needs a boundary. */}
            <Suspense>
                <VisualEditing perspective={perspective} />
            </Suspense>
        </>
    );
};

export default DraftPreview;
