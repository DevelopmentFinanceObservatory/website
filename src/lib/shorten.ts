/** Text cut to fit the link-preview cards (the opengraph-image and card routes). */

/** At most `max` characters, cut at a word break when one is near. */
export const shorten = (text: string, max: number): string => {
    if (text.length <= max) {
        return text;
    }

    const cut = text.slice(0, max - 1);
    const space = cut.lastIndexOf(' ');

    return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
};
