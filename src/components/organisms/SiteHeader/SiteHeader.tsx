import Header from '@/components/organisms/Header/Header';
import { loadSiteCopy } from '@/lib/cms/loader';

/** The site header with its menus and buttons from the CMS. */
const SiteHeader = async () => <Header nav={(await loadSiteCopy()).nav} />;

export default SiteHeader;
