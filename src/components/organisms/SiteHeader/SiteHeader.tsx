import Header from '@/components/organisms/Header/Header';
import { loadPageCopy } from '@/lib/cms/loader';

/** The site header with its menus and buttons from the CMS. */
const SiteHeader = async () => <Header nav={(await loadPageCopy()).nav} />;

export default SiteHeader;
