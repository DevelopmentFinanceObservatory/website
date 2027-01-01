// No db or server-only imports, so a test can run it under plain node.

import { LAYOUT_EVENT_NAMES } from './studioLayoutEvents.ts';
import type { EventName } from './track.ts';

/**
 * The names POST /api/events takes. It refuses every other name, so an event the server records
 * itself cannot arrive through it with unchecked props.
 */
export const BROWSER_EVENT_NAMES = [
    'search.query',
    'search.empty',
    'search.edit',
    'search.error',
    'search.abandon',
    'search.action',
    'search.start_point',
    'search.studio_handoff',
    'search.route_stay',
    'studio.prompt',
    'studio.card',
    'studio.session_end',
    'studio.route_back',
    'studio.download',
    'share.copy',
    'guest.wall_hit',
    'page.view',
    'docs.search',
    'docs.action',
    ...LAYOUT_EVENT_NAMES,
] as const satisfies readonly EventName[];

export type BrowserEventName = (typeof BROWSER_EVENT_NAMES)[number];

export const isBrowserEventName = (name: unknown): name is BrowserEventName =>
    (BROWSER_EVENT_NAMES as readonly unknown[]).includes(name);
