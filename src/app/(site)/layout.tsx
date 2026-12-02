import RouteMove from '@/components/atoms/RouteMove/RouteMove';
import FeedbackWidget from '@/components/organisms/FeedbackWidget/FeedbackWidget';
import SiteFooter from '@/components/organisms/SiteFooter/SiteFooter';
import SiteHeader from '@/components/organisms/SiteHeader/SiteHeader';

// Site chrome (nav + footer) wraps every page except the standalone Studio.
// The whole site, header included, is the layer Studio slides over when
// Get Data moves a question there (RouteMove).
const SiteLayout = ({ children }: Readonly<{ children: React.ReactNode }>) => {
    return (
        <RouteMove layer="under">
            <SiteHeader />
            {children}
            <SiteFooter />
            <FeedbackWidget />
        </RouteMove>
    );
};

export default SiteLayout;
