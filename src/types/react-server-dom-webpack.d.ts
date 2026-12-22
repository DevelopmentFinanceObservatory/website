// React's server component renderer. It is not a dependency in package.json:
// Next's bundler maps the name to its vendored copy under next/dist/compiled,
// the one Next's own server entry imports, so the import resolves only inside a
// Next build, and a Next upgrade that drops the mapping fails the build. The
// vendored copy ships no types.
declare module 'react-server-dom-webpack/server' {
    import type { ReactNode } from 'react';

    export const renderToReadableStream: (
        model: ReactNode,
        clientModules: Record<string, unknown>,
        options?: { onError?: (error: unknown) => void },
    ) => ReadableStream<Uint8Array>;
}
