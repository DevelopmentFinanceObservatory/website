import RouteMove from '@/components/atoms/RouteMove/RouteMove';
import FeedbackWidget from '@/components/organisms/FeedbackWidget/FeedbackWidget';
import Footer from '@/components/organisms/Footer/Footer';
import Header from '@/components/organisms/Header/Header';

// The whole site, header included, is the layer that Studio slides over (RouteMove).
const SiteLayout = ({ children }: Readonly<{ children: React.ReactNode }>) => {
    return (
        <RouteMove layer="under">
            <Header />
            {children}
            <Footer />
            <FeedbackWidget />
        </RouteMove>
    );
};

export default SiteLayout;
