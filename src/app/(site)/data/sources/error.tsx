'use client';

import SourcesError from '@/components/organisms/Sources/SourcesError';

const SourcesErrorPage = ({ retry }: { retry: () => void }) => <SourcesError retry={retry} />;

export default SourcesErrorPage;
