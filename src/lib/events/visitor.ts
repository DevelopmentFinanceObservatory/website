// Path-alias imports are left out, so src/lib/test/events-browser.test.ts runs
// this under plain node.
import { uuid } from '../uuid.ts';

// A random id per browser so a visitor's events string together without an
// account or a cookie. Not an identity: clearing site data makes a new one.
// Stored only with consent to "DFO usage statistics". Events sent without it
// carry a null id.
const VISITOR_KEY = 'dfo-visitor';

/**
 * This tab's view of the visitor id. The id is written when the CMP reports
 * consent and deleted when it reports a refusal, and every read goes to the
 * storage that all tabs share, so a refusal in one tab holds in the others at
 * once.
 */
export const visitor = (storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) => {
    // False until the CMP reports.
    let consented = false;

    return {
        /** The CMP reports this consent to usage statistics. */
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
        /** The id while consent stands, and null without it. */
        id: (): string | null => {
            try {
                return consented ? storage().getItem(VISITOR_KEY) : null;
            } catch {
                return null;
            }
        },
    };
};
