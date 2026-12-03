import RouteMove from '@/components/atoms/RouteMove/RouteMove';
import FeedbackWidget from '@/components/organisms/FeedbackWidget/FeedbackWidget';
import Footer from '@/components/organisms/Footer/Footer';
import Header from '@/components/organisms/Header/Header';
import { HeaderSlotProvider } from '@/components/organisms/Header/HeaderSlot';

// Site chrome (nav + footer) wraps every page except the standalone Studio.
// The whole site, header included, is the layer Studio slides over when
// Get Data moves a question there (RouteMove). A page fills the header's
// slot through HeaderSlot (the docs layout's search and contents buttons).
const SiteLayout = ({ children }: Readonly<{ children: React.ReactNode }>) => {
    return (
        <RouteMove layer="under">
            <HeaderSlotProvider>
                <Header />
                {children}
            </HeaderSlotProvider>
            <Footer />
            <FeedbackWidget />
        </RouteMove>
    );
};

export default SiteLayout;
