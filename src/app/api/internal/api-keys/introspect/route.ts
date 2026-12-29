import { createIntrospection, introspectionSettings } from '@/lib/apiKeys/introspection';
import { keyDb } from '@/lib/db';
import { verifyServiceCaller } from '@/lib/googleServiceToken';
import { createKeyVerifier } from '@/lib/proxy/keyVerifier';
import { keysEnabled } from '@/lib/proxy/keysSwitch';
import { ACCOUNT_DAILY_LIMIT, KEYED_LIMIT } from '@/lib/proxy/rateLimit';
import { userSubject } from '@/lib/tokens/subject';

// POST /api/internal/api-keys/introspect { hash } → { known, … }, for dfo-apis
// alone (lib/apiKeys/introspection has the rules).

export const POST = createIntrospection({
    settings: () => introspectionSettings(process.env),
    verifyCaller: verifyServiceCaller,
    keysEnabled,
    lookup: createKeyVerifier(keyDb).lookup,
    defaults: { rateLimit: KEYED_LIMIT, dailyLimit: ACCOUNT_DAILY_LIMIT },
    subject: userSubject,
});
