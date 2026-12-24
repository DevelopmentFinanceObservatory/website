/** The id on the board of a page's item at `index`. */
export const cardId = (index: number): string => `card-${index + 1}`;

/** The id of the section under the board that holds the notices and files of card `id`. */
export const aboutId = (id: string): string => `about-${id}`;
