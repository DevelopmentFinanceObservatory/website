'use client';

import type { DocsAction } from '@/lib/events/docsAction';
import { track } from '@/lib/events/client';

/** Record a docs page action; `ok` is a copy's outcome, absent for a link. */
export const trackDocsAction = (action: DocsAction, ok?: boolean) =>
    track('docs.action', ok === undefined ? action : { ...action, ok });
