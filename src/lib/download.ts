// Save a blob as a file from the browser (a card's rows).
export const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');

    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
};

// Download the file at a same-origin URL that answers with it as an
// attachment, as a click on a link with `download` does: the browser streams
// it to disk and shows it among its downloads.
export const downloadUrl = (url: string) => {
    const anchor = document.createElement('a');

    anchor.href = url;
    anchor.download = '';
    anchor.click();
};
