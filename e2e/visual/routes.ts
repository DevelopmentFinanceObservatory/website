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
    // Styles added before the screenshot, to blank content the server draws at random.
    css?: string;
    // Elements painted over in the screenshot, for scenes that redraw on timers.
    mask?: string[];
};

export const ROUTES: Route[] = [
    {
        name: 'home',
        path: '/',
        // CreateCanvas's grid fills and ShowcaseCards drop in at random on timers.
        mask: ['[class$="_canvas"]'],
    },
    { name: 'docs', path: '/docs' },
    { name: 'docs-page', path: '/docs/mcp/connect' },
    { name: 'data', path: '/data' },
    { name: 'data-sources', path: '/data/sources' },
    { name: 'about', path: '/about' },
    { name: 'ai-policy', path: '/ai-policy' },
    {
        name: 'studio',
        path: '/studio',
        // pickExamples() draws three example questions on the server per request, and their
        // lengths set the list's height.
        css: '[class*="suggestions"] { visibility: hidden; height: 200px; overflow: hidden; }',
    },
    { name: 'embed-missing', path: '/embed/not-a-share' },
    { name: 'not-found', path: '/does-not-exist' },
];

// The scripted capture: open /docs, follow the header's home link, and capture after the
// client navigation, since a stylesheet that the docs route group loads can outlive it.
export const NAVIGATION = {
    name: 'docs-to-home',
    start: '/docs',
    linkSelector: 'header a[aria-label="DFO — home"]',
    end: '/',
};
