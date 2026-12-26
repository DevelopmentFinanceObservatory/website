import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import Footer from '@/components/organisms/Footer/Footer';
import Header from '@/components/organisms/Header/Header';

import { searchV2Enabled } from '@/lib/search/searchV2Setting';
import { parsePreparingQuery } from '@/lib/search/shareDownload';

import PreparingDownload from './PreparingDownload';

type PreparingPageProps = {
    params: Promise<{ id: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const metadata: Metadata = {
    title: 'Preparing your download — DFO',
    robots: { index: false, follow: false },
};

// Where /s/<id>/download sends the browser when the Datasets API builds the
// file in the background (a 202 with an operation id). The page polls the
// operation and starts the download of the rendering the link asked for
// (`format`, `bundle`) when it is done. A malformed query shows the failure
// message at once. Outside the (site) group, so the chrome is added
// explicitly.
const PreparingPage = async ({ params, searchParams }: PreparingPageProps) => {
    const { id } = await params;
    const query = await searchParams;
    const preparing = parsePreparingQuery({
        get: (name) => {
            const value = query[name];

            return typeof value === 'string' ? value : null;
        },
        has: (name) => typeof query[name] === 'string',
    });

    // An old build ID carries no part index. Return to the share so the reader
    // can choose the right file without polling the retired operation.
    if (preparing && searchV2Enabled()) redirect(`/s/${encodeURIComponent(id)}`);

    return (
        <>
            <Header />
            <main>
                <PreparingDownload shareId={id} preparing={preparing} />
            </main>
            <Footer />
        </>
    );
};

export default PreparingPage;
