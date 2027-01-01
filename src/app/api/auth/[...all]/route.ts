import { toNextJsHandler } from 'better-auth/next-js';

import { auth } from '@/lib/auth/auth';
import { clientIpHandlers } from '@/lib/auth/clientIp';
import { trustedHops } from '@/lib/proxy/caller';

// Each request first gets the client IP header Better Auth keys its limits on.
export const { GET, POST } = clientIpHandlers(toNextJsHandler(auth), trustedHops(process.env));
