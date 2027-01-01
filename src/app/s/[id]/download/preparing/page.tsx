import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = { robots: { index: false, follow: false } };

type PreparingPageProps = { params: Promise<{ id: string }> };

// The old link's build id names no part of a share with several, so the reader chooses there.
const PreparingPage = async ({ params }: PreparingPageProps) =>
    redirect(`/s/${encodeURIComponent((await params).id)}`);

export default PreparingPage;
