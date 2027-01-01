/**
 * Uses the CMP's public v3 browser API. Do not read Usercentrics' own localStorage keys, which are
 * internal to it.
 */

export const CMP_LOADER_SRC = 'https://web.cmp.usercentrics.eu/ui/loader.js';
export const CMP_SETTINGS_ID = 'yv5DSuw_0kFrRJ';

// The "DFO usage statistics" service in the Usercentrics admin.
export const USAGE_STATS_SERVICE = 'L3eMCSMT3WELG7';

type ConsentDetails = {
    services?: Record<string, { consent?: { given?: boolean } } | undefined>;
};

type UcCmp = {
    isInitialized: () => Promise<boolean>;
    getConsentDetails: () => Promise<ConsentDetails>;
    showSecondLayer: () => Promise<void>;
};

declare global {
    interface Window {
        __ucCmp?: UcCmp;
    }
}

const given = (details: ConsentDetails | null | undefined, templateId: string) =>
    details?.services?.[templateId]?.consent?.given === true;

/** False when the CMP is still loading, blocked or uninitialised, or throws. */
export const hasServiceConsent = async (templateId: string): Promise<boolean> => {
    try {
        const cmp = window.__ucCmp;

        if (!cmp || !(await cmp.isInitialized())) return false;

        return given(await cmp.getConsentDetails(), templateId);
    } catch {
        return false;
    }
};

export const onServiceConsent = (templateId: string, listener: (given: boolean) => void) => {
    const handle = (event: Event) =>
        listener(given((event as CustomEvent<ConsentDetails>).detail, templateId));

    window.addEventListener('UC_CONSENT', handle);

    return () => window.removeEventListener('UC_CONSENT', handle);
};

// How long a click made before the CMP loaded waits for it.
const CMP_WAIT_MS = 10_000;

export const showPrivacySettings = () => {
    if (window.__ucCmp) {
        void window.__ucCmp.showSecondLayer().catch(() => {});

        return;
    }

    const open = () => {
        window.clearTimeout(timer);
        void window.__ucCmp?.showSecondLayer().catch(() => {});
    };
    const timer = window.setTimeout(
        () => window.removeEventListener('UC_UI_INITIALIZED', open),
        CMP_WAIT_MS,
    );

    window.addEventListener('UC_UI_INITIALIZED', open, { once: true });
};
