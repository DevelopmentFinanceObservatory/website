/** Exactly `true`. Unset, empty or any other value keeps the Library off. */
export const readLibraryEnabled = (value: string | undefined): boolean => value === 'true';

export type LibraryView = 'open' | 'preview' | null;

/** `preview` for an admin while the Library is off, and null (the 404) for anyone else. */
export const libraryViewOf = (enabled: boolean, isAdmin: boolean): LibraryView => {
    if (enabled) {
        return 'open';
    }

    return isAdmin ? 'preview' : null;
};
