import NotFound from '@/components/organisms/NotFound/NotFound';
import { NOT_FOUND_METADATA } from '@/lib/site';

export const metadata = NOT_FOUND_METADATA;

// Renders inside the site layout. Unmatched URLs use the root not-found.
const SiteNotFoundPage = () => (
    <main>
        <NotFound />
    </main>
);

export default SiteNotFoundPage;
