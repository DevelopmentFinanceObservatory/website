import { NextRequest } from 'next/server';

import { countedCaller } from '@/lib/proxy/caller';
import { mcpAssetPath } from '@/lib/proxy/mcpAssets';
import { forward, forwardAsset, STUDIO_API_BASE } from '@/lib/proxy/forward';

// dfo-ai's combined MCP server (`/mcp/` on the harness), mirrored at the
// site's /mcp for outside MCP clients (see src/lib/proxy/forward).
// It speaks streamable HTTP. POST carries the JSON-RPC message, GET opens
// the server's event stream, DELETE ends a session, and the
// `mcp-session-id` header rides both ways. Every path under /mcp goes to
// the same server, and the target keeps its trailing slash, so the harness
// never answers with a redirect.
//
// The harness guards the server with its own MCP_API_TOKEN. When the proxy
// holds it, it is attached on the caller's behalf (the site is the front
// door). Otherwise the caller's own Authorization header goes through.
// The caller is named in x-dfo-caller by the block dfo-apis counts an address
// by (countedCaller), since the harness passes the name on to it. Each address
// is rate-limited (surface 'mcp' in src/lib/proxy/rateLimit).
//
// The exception is the static files presentation-mcp's views load
// (src/lib/proxy/mcpAssets): `/mcp/presentation/theme-<hash>.css`, the
// renderer's `/mcp/presentation/prefab-<version>/<name>` and the fonts
// `/mcp/presentation/fonts/<name>`. Each is fetched from the same path on the
// harness, public, with its own type, cache and CORS headers and no limit.
const MCP_TOKEN = process.env.MCP_API_TOKEN;

const proxy = async (req: NextRequest, { params }: { params: Promise<{ path?: string[] }> }) => {
    const asset = req.method === 'GET' ? mcpAssetPath((await params).path) : undefined;

    if (asset) {
        return forwardAsset(req, `${STUDIO_API_BASE}/mcp/${asset}`);
    }

    return forward(req, {
        surface: 'mcp',
        target: `${STUDIO_API_BASE}/mcp/${req.nextUrl.search}`,
        bearer: MCP_TOKEN,
        caller: async () => countedCaller(req.headers),
        unreachable: 'The MCP servers are unreachable.',
    });
};

export const GET = proxy;
export const POST = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
