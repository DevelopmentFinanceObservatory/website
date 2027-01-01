import { withSentryConfig } from '@sentry/nextjs/config';
import path from 'path';
import type { NextConfig } from 'next';

import { noindexHeaders } from './src/lib/crawl.ts';

const nextConfig: NextConfig = {
    output: 'standalone',
    devIndicators: false,
    // AGENTS.md is committed and written by hand, so `next dev` leaves it alone.
    agentRules: false,
    // The Cloud SQL connector is Node-only. This also copies it into the standalone output.
    serverExternalPackages: ['@google-cloud/cloud-sql-connector'],
    // Devices on the LAN that may open the dev server by IP (DEV_ORIGINS, comma-separated).
    allowedDevOrigins: (process.env.DEV_ORIGINS ?? '')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    // These say noindex on every response, redirects and errors included. src/proxy.ts sends
    // /data's.
    async headers() {
        return [
            ...noindexHeaders(),
            // src/proxy.ts answers a docs page with its Markdown twin by `Accept`, but its matcher
            // skips paths with an extension, so the twins get `Vary` here. HTML answers are
            // `no-store`.
            { source: '/docs.md', headers: [{ key: 'Vary', value: 'Accept' }] },
            { source: '/docs/:path*', headers: [{ key: 'Vary', value: 'Accept' }] },
        ];
    },
    // ONE's policies cover this site, and the MCP directory listings give these addresses.
    // Temporary, so a later page can take either path without browsers keeping the old target.
    async redirects() {
        return [
            {
                source: '/privacy',
                destination: 'https://www.one.org/info/privacy-policy/',
                permanent: false,
            },
            {
                source: '/terms',
                destination: 'https://www.one.org/info/privacy-policy/#h-terms-and-conditions-nbsp',
                permanent: false,
            },
            // The query passes through, so `dataset` preselects the dataset.
            {
                source: '/graph-explorer/new-sheet',
                destination: '/graph-explorer/seed',
                permanent: false,
            },
            // Publications sits under About. Every other /insights path goes to the home page.
            {
                source: '/insights/publications',
                destination: '/about/publications',
                permanent: true,
            },
            { source: '/insights/:path*', destination: '/', permanent: false },
        ];
    },
    // A docs page's raw Markdown sits beside it, at /docs/<path>.md.
    async rewrites() {
        return {
            beforeFiles: [{ source: '/docs/:path*.zip', destination: '/docs-files/:path*.zip' }],
            afterFiles: [
                { source: '/docs.md', destination: '/docs-md' },
                { source: '/docs/:section/llms-full.txt', destination: '/docs-llms-full/:section' },
                { source: '/docs/:path*.md', destination: '/docs-md/:path*' },
                // /api/v1/* is the address to publish and the one Cloudflare's rules match. The
                // unversioned path stays as an alias. The site's other endpoints are not a public
                // API.
                { source: '/api/search/:path*', destination: '/api/v1/search/:path*' },
                { source: '/api/datasets', destination: '/api/v1/datasets' },
                { source: '/api/datasets/:path*', destination: '/api/v1/datasets/:path*' },
                { source: '/api/graph/:path*', destination: '/api/v1/graph/:path*' },
                { source: '/api/studio/:path*', destination: '/api/v1/studio/:path*' },
            ],
        };
    },
    images: {
        disableStaticImages: true,
    },
    sassOptions: {
        loadPaths: [path.join(__dirname, 'src/styles')],
    },
    turbopack: {
        root: __dirname,
        rules: {
            // src/assets/masks/ is left out so a stylesheet url() there stays a hashed asset.
            '*.svg': {
                condition: { not: { path: /^src\/assets\/masks\// } },
                loaders: ['@svgr/webpack'],
                as: '*.js',
            },
        },
    },
};

// Source maps upload only with SENTRY_AUTH_TOKEN (+ org and project) at build time. Browser reports
// use src/app/api/monitoring, not the plugin's rewrite.
export default withSentryConfig(nextConfig, {
    org: process.env.SENTRY_ORG,
    project: process.env.SENTRY_PROJECT,
    authToken: process.env.SENTRY_AUTH_TOKEN,
    silent: !process.env.CI,
    widenClientFileUpload: true,
    disableLogger: true,
});
