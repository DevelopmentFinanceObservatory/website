/**
 * Download Image for a Studio card, written to a PNG. The card is photographed whole because
 * Chart.js's `toBase64Image()` gives the plot alone, with no title, source line or DFO mark, and a
 * chart must keep its source wherever it goes.
 * html-to-image loads on the first download, since it is large and most readers never need it.
 */

const DATA_ATTR = 'data-card-id';

export const cardNode = (id: string): HTMLElement | null =>
    document.querySelector<HTMLElement>(`[${DATA_ATTR}="${CSS.escape(id)}"] article`);

export const cardImageName = (title: string, today = new Date()): string => {
    const slug =
        title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 60) || 'card';

    return `${slug}-${today.toISOString().slice(0, 10)}.png`;
};

const boxSize = (el: Element, side: 'width' | 'height'): number =>
    parseFloat(getComputedStyle(el)[side]) || 0;

/**
 * A copy of `node` to photograph, beside it in the same slot so it takes the same styles.
 * html-to-image has no hook on its clone, so only a separate element leaves the card on the sheet
 * untouched.
 * The live note stops at a capped height and scrolls. The copy's `data-export` lifts the cap
 * (CardChrome.module.scss), and the copy grows by the lines that uncovers so the body above keeps
 * its size. The holder is a zero-size box that clips the copy, so it stays out of sight and cannot
 * widen the board's scroll area.
 */
const exportCopy = (node: HTMLElement, holder: HTMLElement): HTMLElement => {
    const copy = node.cloneNode(true) as HTMLElement;
    const width = boxSize(node, 'width');
    const height = boxSize(node, 'height');

    // The live card keeps the ids. A duplicate would answer its lookups.
    copy.removeAttribute('id');
    copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    copy.setAttribute('data-export', '');
    Object.assign(copy.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        width: `${width}px`,
        height: `${height}px`,
        // The card's entrance animation would replay from transparent.
        animation: 'none',
        transition: 'none',
    });
    holder.setAttribute('aria-hidden', 'true');
    holder.inert = true;
    Object.assign(holder.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        width: '0',
        height: '0',
        overflow: 'hidden',
        pointerEvents: 'none',
    });
    holder.append(copy);
    node.after(holder);

    // `cloneNode` copies a canvas's size and leaves it blank. `drawImage` throws on a canvas with
    // no width or height.
    const canvases = node.querySelectorAll('canvas');

    copy.querySelectorAll('canvas').forEach((canvas, index) => {
        if (canvas.width > 0 && canvas.height > 0) {
            canvas.getContext('2d')?.drawImage(canvases[index], 0, 0);
        }
    });

    const liveNotes = node.querySelectorAll('[data-note]');
    let hidden = 0;

    copy.querySelectorAll('[data-note]').forEach((note, index) => {
        hidden += Math.max(0, boxSize(note, 'height') - boxSize(liveNotes[index], 'height'));
    });
    copy.style.height = `${height + hidden}px`;

    return copy;
};

/** The card as a PNG at twice the screen's scale, so it stands up in a slide. Anything marked
 *  `data-no-export`, such as the card's controls, is left out, and a note is written in full. */
export const cardImageBlob = async (node: HTMLElement): Promise<Blob> => {
    const { toBlob } = await import('html-to-image');
    // Created before the try, so the finally can remove it however far `exportCopy` got.
    const holder = document.createElement('div');
    let blob: Blob | null;

    try {
        blob = await toBlob(exportCopy(node, holder), {
            pixelRatio: 2,
            // Without the card's own face the sheet's grid would show through wherever the card is
            // not opaque.
            backgroundColor: getComputedStyle(node).backgroundColor,
            filter: (child) =>
                !(child instanceof HTMLElement) || !child.hasAttribute('data-no-export'),
        });
    } finally {
        holder.remove();
    }

    if (!blob) {
        throw new Error('The image could not be written.');
    }

    return blob;
};

export const downloadCardImage = async (node: HTMLElement, name: string): Promise<void> => {
    const blob = await cardImageBlob(node);

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = name;
    link.click();

    URL.revokeObjectURL(url);
};
