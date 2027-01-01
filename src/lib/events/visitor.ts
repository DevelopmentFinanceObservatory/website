// No path-alias imports, so a test runs this under plain node.
import { uuid } from '../uuid.ts';

// A random id per browser, which clearing site data renews. Stored only with consent to "DFO usage
// statistics". Events sent without it have a null id.
const VISITOR_KEY = 'dfo-visitor';

/**
 * Every read goes to the storage that all tabs share, so a refusal in one tab applies in the others
 * at once.
 */
export const visitor = (storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) => {
    let consented = false;

    return {
        report: (given: boolean) => {
            consented = given;

            try {
                if (!given) {
                    storage().removeItem(VISITOR_KEY);
                } else if (!storage().getItem(VISITOR_KEY)) {
                    storage().setItem(VISITOR_KEY, uuid());
                }
            } catch {
                // Storage is blocked, so nothing is stored.
            }
        },
        id: (): string | null => {
            try {
                return consented ? storage().getItem(VISITOR_KEY) : null;
            } catch {
                return null;
            }
        },
    };
};
