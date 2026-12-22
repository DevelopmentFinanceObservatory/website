import { checkStoredCards, storedNativeCards } from '../components/sharePages.ts';
import type { CheckedShare, CreateShareBody, SharesBackend } from './apisShares.ts';

/**
 * Stores the share `body` through `create`, once dfo-apis has served every v2
 * card whose values the payload holds, on the canvas or off it, so no share
 * stores a withdrawn card. `body` comes from a Studio save, which the browser
 * sends. A card dfo-apis refuses is thrown as a `CardsRefusedError` and
 * nothing is created. `token` mints the caller's token for those reads, and
 * runs only when there are any. `makeShare` and the Library's publish both
 * store their shares here, and `CheckedShare` keeps any other code from it.
 */
export const storeStudioShare = async <T>(
    backend: SharesBackend,
    body: CreateShareBody,
    token: () => string | undefined,
    create: (body: CheckedShare) => Promise<T>,
): Promise<T> => {
    const cards = storedNativeCards(body.payload);

    if (cards.length) {
        await checkStoredCards(backend, cards, token());
    }

    return create(body as CheckedShare);
};
