'use client';

import Script from 'next/script';
import { useSyncExternalStore } from 'react';

import { isEmbedPath } from '@/lib/embed';

const MEASUREMENT_ID = 'G-NCWQ8XTXG1';

// Dev and production run the same build. The host name tells them apart.
const PRODUCTION_HOSTS = ['developmentfinance.org', 'www.developmentfinance.org'];

declare global {
    interface Window {
        gtag?: (...args: unknown[]) => void;
    }
}

const noSubscribe = () => () => {};
const isEnabled = () =>
    PRODUCTION_HOSTS.includes(window.location.hostname) &&
    !isEmbedPath(window.location.pathname) &&
    typeof window.gtag === 'function';

// Never in embeds, which load no consent manager. The gtag check keeps GA4 off until the consent
// defaults script has run. Enhanced measurement records App Router navigations.
const GoogleAnalytics = () => {
    const enabled = useSyncExternalStore(noSubscribe, isEnabled, () => false);

    if (!enabled) return null;

    return (
        <>
            <Script
                id="ga-gtag"
                src={`https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`}
            />
            <Script id="ga-config">
                {`gtag('js', new Date()); gtag('config', '${MEASUREMENT_ID}');`}
            </Script>
        </>
    );
};

export default GoogleAnalytics;
