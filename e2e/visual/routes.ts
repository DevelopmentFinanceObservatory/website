export type Viewport = { name: string; width: number; height: number };

export const VIEWPORTS: Viewport[] = [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'phone', width: 390, height: 844 },
];

// `/embed/not-a-share` and `/does-not-exist` render the 404 pages, which need no database row.
export type Route = {
    name: string;
    path: string;
    status: 200 | 404;
    css?: string;
    // For scenes that redraw on timers. A selector that matches nothing fails the capture.
    mask?: string[];
};

// Components that animate or draw at random have `data-visual-noise`.
const NOISE = '[data-visual-noise]';

export const HOME_MASK = [NOISE];

export const ROUTES: Route[] = [
    {
        name: 'home',
        path: '/',
        status: 200,
        // CreateCanvas's grid fills and ShowcaseCards drop in at random on timers.
        mask: HOME_MASK,
    },
    { name: 'docs', path: '/docs', status: 200 },
    { name: 'docs-page', path: '/docs/mcp/connect', status: 200 },
    { name: 'data', path: '/data', status: 200 },
    { name: 'data-sources', path: '/data/sources', status: 200 },
    { name: 'about', path: '/about', status: 200 },
    { name: 'ai-policy', path: '/ai-policy', status: 200 },
    {
        name: 'studio',
        path: '/studio',
        status: 200,
        // pickExamples() draws three questions per request, and their lengths set the list's
        // height.
        css: `${NOISE} { visibility: hidden; height: 200px; overflow: hidden; }`,
        mask: [NOISE],
    },
    { name: 'embed-missing', path: '/embed/not-a-share', status: 404 },
    { name: 'not-found', path: '/does-not-exist', status: 404 },
];

// A stylesheet that the docs route group loads can outlive a client navigation from it.
export const NAVIGATION = {
    name: 'docs-to-home',
    start: '/docs',
    linkSelector: 'header a[aria-label="DFO — home"]',
    end: '/',
    mask: HOME_MASK,
};
