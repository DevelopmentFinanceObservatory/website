// The bounds of each field, from the website's own module, so the Studio
// refuses exactly what the site would not show. content.ts has no imports.
import { link, LIMITS } from '../../src/lib/cms/content.ts';

// The site's own predicates, so the Studio refuses exactly what the site
// would replace with its default.
export {
    attributionLength,
    email,
    isLibraryHref,
    LIMITS,
    link,
    path,
    target,
} from '../../src/lib/cms/content.ts';

/** A validation for a string that holds a letter or a digit. Sanity's own
 *  `required()` accepts a string of spaces, which the site reads as empty. */
export const filled = (value: string | undefined): true | string =>
    value !== undefined && /[\p{L}\p{N}]/u.test(value)
        ? true
        : 'Write at least one letter or digit.';

/** A validation for an address of another website: https, with a host and
 *  no credentials, as the site's `link` reads it. */
export const website = (value: string | undefined): true | string =>
    value === undefined || link(value) !== null
        ? true
        : `Write a full address that starts with https://, up to ${LIMITS.href} characters.`;
