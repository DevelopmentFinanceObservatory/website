'use client';

import type { DocsAction } from '@/lib/events/docsAction';
import { track } from '@/lib/events/client';

/**
 * Record a docs page action; `ok` is a copy's outcome, absent for a link. `page`
 * is the path the action started on, when the reader may since have left it.
 */
export const trackDocsAction = (action: DocsAction, ok?: boolean, page?: string) =>
    track('docs.action', ok === undefined ? action : { ...action, ok }, page);
