export type Viewport = { name: string; width: number; height: number };

export const VIEWPORTS: Viewport[] = [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'phone', width: 390, height: 844 },
];

// Ten routes, each captured whole-page on both servers. `/embed/not-a-share` and
// `/does-not-exist` render the embed and site 404 pages, which need no database row.
export type Route = {
    name: string;
    path: string;
    // The main document's status on both servers.
    status: 200 | 404;
    // Styles added before the screenshot, to blank content the server draws at random.
    css?: string;
    // Elements painted over in the screenshot, for scenes that redraw on timers. A selector
    // that matches nothing fails the capture.
    mask?: string[];
};

// Components that animate or draw at random carry `data-visual-noise`: CreateCanvas's grid
// on the home page and the example-question list on Studio's landing.
const NOISE = '[data-visual-noise]';

// The home page's masks, shared with the scripted capture that ends on `/`.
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
        // pickExamples() draws three example questions on the server per request, and their
        // lengths set the list's height.
        css: `${NOISE} { visibility: hidden; height: 200px; overflow: hidden; }`,
        mask: [NOISE],
    },
    { name: 'embed-missing', path: '/embed/not-a-share', status: 404 },
    { name: 'not-found', path: '/does-not-exist', status: 404 },
];

// The scripted capture: open /docs, follow the header's home link, and capture after the
// client navigation, since a stylesheet that the docs route group loads can outlive it.
export const NAVIGATION = {
    name: 'docs-to-home',
    start: '/docs',
    linkSelector: 'header a[aria-label="DFO — home"]',
    end: '/',
    mask: HOME_MASK,
};
