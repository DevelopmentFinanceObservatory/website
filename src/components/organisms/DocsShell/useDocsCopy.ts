'use client';

import { useCopyButton } from 'fumadocs-ui/utils/use-copy-button';
import { useState, type MouseEventHandler } from 'react';

import { trackDocsAction } from './docsEvents';

import type { DocsAction } from '@/lib/events/docsAction';
import { recordCopy } from '@/lib/events/docsRecord';

export type DocsCopyState = 'idle' | 'copied' | 'failed';

/** Fumadocs' copy button state with a failed outcome. Fumadocs' hook leaves a rejection unhandled
 *  and shows nothing, so this one shows `failed` for as long as a copy reads `copied`, and logs the
 *  error with `url`, the address being copied or fetched. */
export const useDocsCopy = (
    copy: () => Promise<void>,
    url: string,
    action: DocsAction,
): [state: DocsCopyState, onClick: MouseEventHandler] => {
    const [failed, setFailed] = useState(false);
    const [shown, onClick] = useCopyButton(async () => {
        setFailed(false);

        try {
            await recordCopy(
                copy,
                () => location.pathname,
                (ok, page) => trackDocsAction(action, ok, page),
            );
        } catch (error) {
            setFailed(true);
            console.error('docs_copy_failed', { url, error });
        }
    });

    return [shown ? (failed ? 'failed' : 'copied') : 'idle', onClick];
};
