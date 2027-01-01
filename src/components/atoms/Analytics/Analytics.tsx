import ConsentRecovery from './ConsentRecovery';
import { CONSENT_SCRIPTS } from './consentScripts';

// GA4 renders only here, through ConsentRecovery, so it never runs without the Consent Mode
// defaults. The prototypes app renders this too: it shares the site's origin and so its visitors'
// choices.
//
// Both scripts are plain inline <script> tags, which run in source order while the browser parses
// the HTML. next/script's beforeInteractive would defer them until Next's client chunks load, which
// delays the banner, the largest paint of a first visit. They sit inside <body>, since a <script>
// straight under <html> breaks hydration.
const Analytics = () => (
    <>
        {CONSENT_SCRIPTS.map(({ id, code }) => (
            <script key={id} id={id} dangerouslySetInnerHTML={{ __html: code }} />
        ))}
        <ConsentRecovery />
    </>
);

export default Analytics;
