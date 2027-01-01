import { Suspense } from 'react';

import SeedSheet from '@/components/organisms/SeedSheet/SeedSheet';

/** The client organism reads the URL query, so it renders inside Suspense. */
const SeedPage = () => (
    <Suspense fallback={null}>
        <SeedSheet />
    </Suspense>
);

export default SeedPage;
