import { SITE_NAME } from '../site.ts';

// The colours are the site's own (src/styles/_variables.scss), written out because the page loads no
// stylesheet: the not-found page's on light, and the site's dark sections' on dark.
const STYLE = `
:root{color-scheme:light dark;--ground:#f6f6e8;--box:#ececdb;--text:#484842;--button:#484842;--label:#f6f6e8}
@media (prefers-color-scheme:dark){:root{--ground:#3d3d3d;--box:#484842;--text:#f7f7ee;--button:#ededde;--label:#484842}}
*{box-sizing:border-box;margin:0}
body{display:flex;flex-direction:column;min-height:100vh;min-height:100dvh;color:var(--text);background:var(--ground);font-family:Outfit,system-ui,sans-serif}
header{padding:20px;font-weight:800;letter-spacing:-.02em;text-align:center}
main{width:min(100%,740px);margin-top:auto;padding:clamp(20px,4vw,40px) 20px 20px;background:var(--box)}
h1{font-size:clamp(32px,5vw,60px);font-weight:800;line-height:1;letter-spacing:-.04em}
p{max-width:437px;margin:24px 0 32px;font-size:19px;font-weight:300;line-height:1.3}
a{display:inline-block;padding:10px 12px;border-radius:4px;color:var(--label);background:var(--button);font-size:14px;font-weight:500;line-height:1;text-decoration:none}
a:focus-visible{outline:2px solid var(--text);outline-offset:2px}
`;

/** The page a withdrawn share answers with, in the look of the site's not-found page and whole in one
 *  response: no script, stylesheet or font is fetched. `title` is trusted HTML. An embed's link
 *  (`framed`) opens a tab, since its frame is part of another site's page. */
export const withdrawnPage = (title: string, framed: boolean): string =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${STYLE}</style></head><body><header>${SITE_NAME}</header><main><h1>${title}</h1><p>It was withdrawn, so this link has nothing to show.</p><a href="/"${framed ? ' target="_blank" rel="noopener"' : ''}>Back to home</a></main></body></html>`;
