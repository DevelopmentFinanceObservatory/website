/**
 * The public static files of presentation-mcp that /mcp serves apart from the rate-limited MCP
 * endpoint. Next.js hands the route its segments decoded, so a segment is matched whole against a
 * strict pattern, and `..` or a slash, encoded or not, never matches.
 */
const THEME_FILE = /^theme-[0-9a-f]{1,64}\.css$/;
const PREFAB_DIR = /^prefab-[0-9]+\.[0-9]+\.[0-9]+$/;
// Names can have inner dots (`purify.es-B0GVEFWD.js`), but no empty part, so `..` never matches.
const PREFAB_FILE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:js|css)$/;
const FONT_FILE = /^[a-z0-9-]+\.woff2$/;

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
