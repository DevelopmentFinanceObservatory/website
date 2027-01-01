import type { Metadata } from 'next';
import { headers } from 'next/headers';

import { ExplorerDataProvider } from '@/components/organisms/GraphExplorer/useExplorerData';
import ReaderRefused from '@/components/organisms/ReaderRefused/ReaderRefused';
import { requireReader } from '@/lib/auth/requireReader';
import { graphExplorerSignIn, REQUEST_PATH_HEADER } from '@/lib/graphExplorer/signIn';

export const metadata: Metadata = {
    title: 'Graph Explorer — DFO',
    robots: { index: false, follow: false },
};

/**
 * src/proxy.ts passes the requested path in REQUEST_PATH_HEADER. A value that is not a Graph
 * Explorer path sends the visitor to /graph-explorer after sign-in.
 */
const GraphExplorerLayout = async ({ children }: Readonly<{ children: React.ReactNode }>) => {
    const requested = (await headers()).get(REQUEST_PATH_HEADER);
    const decision = await requireReader({ signIn: graphExplorerSignIn(requested) });

    if (decision.kind !== 'admitted') {
        return <ReaderRefused email={decision.user.email} reason={decision.kind} />;
    }

    return <ExplorerDataProvider>{children}</ExplorerDataProvider>;
};

export default GraphExplorerLayout;
