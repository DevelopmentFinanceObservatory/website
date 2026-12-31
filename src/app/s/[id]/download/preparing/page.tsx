import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = { robots: { index: false, follow: false } };

type PreparingPageProps = { params: Promise<{ id: string }> };

// An old link to a build that a page waited on. The build id names no file, and
// no part of a share with several, so the reader chooses it on the share.
const PreparingPage = async ({ params }: PreparingPageProps) =>
    redirect(`/s/${encodeURIComponent((await params).id)}`);

export default PreparingPage;
