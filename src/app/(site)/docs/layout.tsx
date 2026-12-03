import DocsShell from '@/components/organisms/DocsShell/DocsShell';
import { docsLayout } from '@/lib/docs/layout/current';
import { docsCorpusSetting } from '@/lib/docs/source/setting';
import { docsCorpus } from '@/lib/docs/source/source';

import './docs.css';

// The docs pages render in the Fumadocs docs layout (DocsShell) or, as the
// classic layout, each in the site's own Docs organism. DOCS_FUMADOCS and the
// `docs_layout` cookie pick one per request (src/lib/docs/layout/flag.ts);
// the pages ask the same question to pick their body. With no corpus set the
// docs pages answer 503 in the proxy, and the routes beside them (status)
// render on their own.
const DocsRouteLayout = async ({ children }: Readonly<{ children: React.ReactNode }>) => {
    if (!docsCorpusSetting() || (await docsLayout()) === 'classic') {
        return children;
    }

    return <DocsShell corpus={await docsCorpus()}>{children}</DocsShell>;
};

export default DocsRouteLayout;
