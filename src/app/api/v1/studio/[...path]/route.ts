import { getUser } from '@/lib/auth/session';
import { claimConversationOwner, conversationOwners } from '@/lib/chat/conversationStore';
import { studioProxy } from '@/lib/studio/studioProxy';

// The Studio harness (`/api/studio/*` on dfo-ai), under the site's domain.
const proxy = studioProxy({
    getUser,
    ownersOf: conversationOwners,
    claimOwner: claimConversationOwner,
});

export const GET = proxy;
export const POST = proxy;
export const OPTIONS = proxy;
