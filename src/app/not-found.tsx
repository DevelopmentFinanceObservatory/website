import type { Metadata } from 'next';

import SiteFooter from '@/components/organisms/SiteFooter/SiteFooter';
import SiteHeader from '@/components/organisms/SiteHeader/SiteHeader';
import NotFound from '@/components/organisms/NotFound/NotFound';

export const metadata: Metadata = { title: 'Page not found — DFO' };

// Unmatched routes land here, outside the (site) group, so the chrome is
// added explicitly.
const NotFoundPage = () => (
    <>
        <SiteHeader />
        <main>
            <NotFound />
        </main>
        <SiteFooter />
    </>
);

export default NotFoundPage;
