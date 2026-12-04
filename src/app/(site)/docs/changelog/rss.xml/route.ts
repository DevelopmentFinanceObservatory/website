import { docsRoute, textResponse } from '@/lib/docs/llms/log';
import { changelogFeed, changelogFeedServed, changelogIndexOf } from '@/lib/docs/source/changelog';
import { docsCorpus } from '@/lib/docs/source/source';

// The changelog as RSS 2.0, from the live corpus version. It answers 404
// while DOCS_FUMADOCS is off (changelogFeedServed) and while the corpus has no
// changelog/index.md. Dynamic so each read reaches the request log.
export const dynamic = 'force-dynamic';

const feedOf = async (flag: string | undefined): Promise<string | undefined> => {
    if (!changelogFeedServed(flag)) {
        return undefined;
    }

    const corpus = await docsCorpus();

    return changelogIndexOf(corpus) ? changelogFeed(corpus) : undefined;
};

export const GET = docsRoute(async (request: Request) =>
    textResponse(
        request,
        await feedOf(process.env.DOCS_FUMADOCS),
        'application/rss+xml; charset=utf-8',
    ),
);
