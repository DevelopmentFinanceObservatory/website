import { CMP_LOADER_SRC, CMP_SETTINGS_ID } from '@/lib/consent';
import { EMBED_PREFIX } from '@/lib/embed';

// Analytics renders these inline, and ConsentRecovery runs them again after React commits the root
// layout. Each sets a window flag, so it runs exactly once per page load.

// All denied until the visitor chooses. gtag is assigned to window because a function declaration
// inside a block is hoisted to the global scope only when the block runs.
const CONSENT_DEFAULTS = `if (!window.__dfoConsentDefaults) {
    window.__dfoConsentDefaults = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', {
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
        analytics_storage: 'denied',
        wait_for_update: 500,
    });
}`;

// Embeds (/embed/) run inside other sites and load no consent manager. A separate root layout for
// them would leave unknown URLs' 404 without the consent scripts in Next 16, or need its
// experimental globalNotFound flag.
//
// When hydration fails, React renders the root on the client and removes every <body> child it does
// not own except scripts and styles, the banner and the consent sharing iframe included.
// Usercentrics never removes either node itself, so the observer puts them back.
const CMP_LOADER = `if (!window.__dfoCmpLoader && !location.pathname.startsWith(${JSON.stringify(EMBED_PREFIX)})) {
    window.__dfoCmpLoader = true;
    const cmp = document.createElement('script');
    cmp.id = 'usercentrics-cmp';
    cmp.src = '${CMP_LOADER_SRC}';
    cmp.setAttribute('data-settings-id', '${CMP_SETTINGS_ID}');
    cmp.async = true;
    document.head.appendChild(cmp);
    const cmpNodes = ['usercentrics-cmp-ui', 'uc-cross-domain-consent-sharing-bridge'];
    new MutationObserver((records) => {
        for (const record of records) {
            for (const node of record.removedNodes) {
                if (node instanceof Element && cmpNodes.includes(node.id) && !node.isConnected) {
                    document.body.appendChild(node);
                }
            }
        }
    }).observe(document.body, { childList: true });
}`;

// In run order: the defaults before the loader.
export const CONSENT_SCRIPTS = [
    { id: 'consent-defaults', code: CONSENT_DEFAULTS },
    { id: 'usercentrics-cmp-loader', code: CMP_LOADER },
] as const;
