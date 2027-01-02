// Click a link to `href` that has the `download` attribute.
const clickDownload = (href: string, filename: string) => {
    const anchor = document.createElement('a');

    anchor.href = href;
    anchor.download = filename;
    anchor.click();
};

/**
 * Download the file at `href` through a link with an empty `download`
 * attribute, which keeps the page in place when a link of the site's own is
 * refused: a page sent to that address shows the refusal's JSON instead. The
 * file takes the name its Content-Disposition gives. The attribute names none,
 * since WebKit saves a refusal's JSON too, and under a name such as `data.csv`
 * it would look like the data. A browser ignores the attribute on a link to
 * another origin and opens that link as a page.
 */
export const downloadFile = (href: string) => clickDownload(href, '');

// Save a blob as a file from the browser (a card's rows).
export const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);

    clickDownload(url, filename);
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
