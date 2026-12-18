import { aboutPage } from './aboutPage';
import { aiPolicyPage } from './aiPolicyPage';
import { dataPage, publicationsPage, sourcesPage } from './headedPage';
import { homePage } from './homePage';
import { libraryPage } from './libraryPage';
import { hero } from './modules/hero';
import { seo } from './modules/seo';
import { navigation } from './navigation';
import { partner } from './partner';
import { publication } from './publication';
import { roadmapPage } from './roadmapPage';
import { siteSettings } from './siteSettings';
import { studioPage } from './studioPage';

// The modules are object types a page document names as the type of a
// field, so two pages that show a hero share one definition of it.
export const schemaTypes = [
    homePage,
    aboutPage,
    aiPolicyPage,
    publicationsPage,
    studioPage,
    dataPage,
    sourcesPage,
    roadmapPage,
    libraryPage,
    navigation,
    siteSettings,
    partner,
    publication,
    hero,
    seo,
];

/** The documents that exist once, each under an id equal to its type. */
export const SINGLETONS = [
    { type: 'homePage', title: 'Home page' },
    { type: 'aboutPage', title: 'About page' },
    { type: 'aiPolicyPage', title: 'AI policy page' },
    { type: 'publicationsPage', title: 'Publications page' },
    { type: 'studioPage', title: 'Studio page' },
    { type: 'dataPage', title: 'Data page' },
    { type: 'sourcesPage', title: 'Sources page' },
    { type: 'roadmapPage', title: 'Roadmap page' },
    { type: 'libraryPage', title: 'Library page' },
    { type: 'navigation', title: 'Navigation' },
    { type: 'siteSettings', title: 'Site settings' },
] as const;
