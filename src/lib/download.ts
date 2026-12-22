// Save a blob as a file from the browser (a card's rows).
export const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');

    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
};

/** Whether a click on a download link is left to the browser: any button but
 *  the primary one, or any modifier key, opens, saves or copies the link as
 *  the reader asked. A plain primary click is the page's to handle. */
export const followsNatively = (event: {
    button: number;
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
}): boolean =>
    event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
