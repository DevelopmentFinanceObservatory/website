/** Takes off only the wrapping underscores: one inside the note's text is kept. */
export const plainTextFromNote = (note: string): string => note.replace(/^_|_$/g, '');
