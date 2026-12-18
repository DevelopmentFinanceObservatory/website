/**
 * The public static files of presentation-mcp that /mcp serves apart from
 * the rate-limited MCP endpoint (src/app/mcp/[[...path]]/route.ts), as the
 * path below `/mcp/` on the harness: the theme stylesheet, the renderer's
 * files under `prefab-<version>/` and the fonts. Next.js hands the route its
 * segments decoded, so a segment is matched whole against a strict pattern;
 * `..`, a slash or an encoded one never matches.
 */
const THEME_FILE = /^theme-[0-9a-f]{1,64}\.css$/;
const PREFAB_DIR = /^prefab-[0-9]+\.[0-9]+\.[0-9]+$/;
// Vendored chunk names can carry inner dots (`purify.es-B0GVEFWD.js`); each
// dot-separated part must be non-empty, so `..` never matches.
const PREFAB_FILE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:js|css)$/;
const FONT_FILE = /^[a-z0-9-]+\.woff2$/;

/**
 * The harness path below `/mcp/` for the catch-all route's `path` segments
 * when they name a public asset, otherwise undefined.
 */
export const mcpAssetPath = (path: readonly string[] | undefined): string | undefined => {
    const [dir, a, b, ...rest] = path ?? [];

    if (dir !== 'presentation' || a === undefined || rest.length > 0) {
        return undefined;
    }

    if (b === undefined) {
        return THEME_FILE.test(a) ? `presentation/${a}` : undefined;
    }

    if (PREFAB_DIR.test(a) && PREFAB_FILE.test(b)) {
        return `presentation/${a}/${b}`;
    }

    return a === 'fonts' && FONT_FILE.test(b) ? `presentation/fonts/${b}` : undefined;
};
