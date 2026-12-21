// The bounds of each field, from the website's own module, so the Studio
// refuses exactly what the site would not show. content.ts has no imports.
import { link, LIMITS, outward } from '../../src/lib/cms/content.ts';

// The site's own predicates, so the Studio refuses exactly what the site
// would replace with its default.
export {
    assetOf,
    COUNT_TOKEN,
    countFault,
    DATE_TOKEN,
    email,
    HERO_PAGES,
    headlineMisfit,
    heroRuleOf,
    type ImageRule,
    isLibraryHref,
    LIMITS,
    link,
    PUBLICATION_COVER,
    policyListFault,
    readImage,
    SHARE_IMAGE,
    SITE_PAGES,
    sitePage,
    target,
    textLength,
    tokenFault,
} from '../../src/lib/cms/content.ts';

/** A validation for a string that holds a letter or a digit. Sanity's own
 *  `required()` accepts a string of spaces, which the site reads as empty. */
export const filled = (value: string | undefined): true | string =>
    value !== undefined && /[\p{L}\p{N}]/u.test(value)
        ? true
        : 'Write at least one letter or digit.';

/** A validation for a list the site reads with each item written once,
 *  compared trimmed. An item not yet typed in has no string to compare. */
export const writtenOnce =
    (message: string) =>
    (items: (string | undefined)[] | undefined): true | string => {
        const typed = (items ?? []).flatMap((item) => (item === undefined ? [] : [item.trim()]));

        return new Set(typed).size === typed.length ? true : message;
    };

/** A validation for an address of another website: https, with a host and
 *  no credentials, as the site's `link` reads it. */
export const website = (value: string | undefined): true | string =>
    value === undefined || link(value) !== null
        ? true
        : `Write a full address that starts with https://, up to ${LIMITS.href} characters.`;

/** A validation for an address of another website on a link that shows
 *  whether the Library is open or not, as the site's `outward` reads it. */
export const websiteNotLibrary = (value: string | undefined): true | string => {
    const valid = website(value);

    return valid !== true || value === undefined || outward(value) !== null
        ? valid
        : 'This link shows while the Library is closed, so it cannot lead to the Library.';
};
