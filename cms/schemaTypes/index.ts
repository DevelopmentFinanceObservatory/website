import { homePage } from './homePage';
import { navigation } from './navigation';
import { siteSettings } from './siteSettings';

export const schemaTypes = [homePage, navigation, siteSettings];

/** The documents that exist once, each under an id equal to its type. */
export const SINGLETONS = [
    { type: 'homePage', title: 'Home page' },
    { type: 'navigation', title: 'Navigation' },
    { type: 'siteSettings', title: 'Site settings' },
] as const;
