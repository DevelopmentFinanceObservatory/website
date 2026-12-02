import Footer from '@/components/organisms/Footer/Footer';
import { loadSiteCopy } from '@/lib/cms/loader';

/** The site footer with its columns, legal links, funder statement and
 *  contact copy from the CMS. The rest of the copy stays on the server. */
const SiteFooter = async () => {
    const { nav, attribution, contactEmail, contactHeading, contactLabel } = await loadSiteCopy();

    return <Footer copy={{ nav, attribution, contactEmail, contactHeading, contactLabel }} />;
};

export default SiteFooter;
