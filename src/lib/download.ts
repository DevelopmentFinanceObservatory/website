const clickDownload = (href: string, filename: string) => {
    const anchor = document.createElement('a');

    anchor.href = href;
    anchor.download = filename;
    anchor.click();
};

/**
 * The `download` attribute keeps the page in place when a link of the site is refused, where the
 * page would otherwise show the refusal's JSON. It names no file, since WebKit saves a refusal's
 * JSON too, and under a name such as `data.csv` it would look like the data. A browser ignores the
 * attribute on a link to another origin.
 */
export const downloadFile = (href: string) => clickDownload(href, '');

export const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);

    clickDownload(url, filename);
    URL.revokeObjectURL(url);
};

/** With any button but the primary one, or any modifier key, the browser opens, saves or copies
 *  the link as the reader asked. */
export const followsNatively = (event: {
    button: number;
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
}): boolean =>
    event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
