import { Component, type RefObject } from 'react';

import styles from './TopBar.module.scss';

import { PLACEHOLDER_TITLE } from '@/lib/chat/sessionTitle';
import { keptWords } from '@/lib/studio/titleWords';

// A word that slides starts and stops gently, and the soft edge that uncovers a
// whole title moves at a near-even speed.
const SLIDE = 'cubic-bezier(0.77, 0, 0.175, 1)';
const SWEEP = 'cubic-bezier(0.45, 0, 0.25, 1)';

// For titles that share words, the dropped words fade, the shared ones slide,
// and the new ones fade in one after another.
const DROP_MS = 140;
const SLIDE_MS = 340;
const SLIDE_DELAY_MS = 60;
const WORD_MS = 240;
const WORD_DELAY_MS = 240;
const WORD_STEP_MS = 45;
const BLUR = 'blur(2px)';

// For titles that do not, the old one fades, then the new one is uncovered
// from the left, taking longer the wider it is.
const OUT_MS = 150;
const SWEEP_DELAY_MS = 110;
const SWEEP_MS_PER_PX = 1.1;
const SWEEP_MIN_MS = 260;
const SWEEP_MAX_MS = 520;
const PENCIL_MS = 180;

// With reduced motion, the old title fades out, then the new one fades in.
const STILL_IN_MS = 260;

type Props = {
    title: string;
    // Counts the titles a running turn sent (useCanvasDocument).
    writes: number;
    // The rename field stands in for the title.
    editing: boolean;
    textRef: RefObject<HTMLElement | null>;
    pencilRef: RefObject<HTMLElement | null>;
};

/** The title as drawn just before React commits a new one. */
type Snapshot = { copy: HTMLElement; box: DOMRect; whole: boolean; pencil: DOMRect };

const changed = (from: Props, to: Props) => from.title !== to.title || from.editing !== to.editing;

/** Whether the title changed because a running turn wrote it, or because the
 *  first turn ended without one and the placeholder gives way. */
const written = (from: Props, to: Props) =>
    from.title !== to.title &&
    (from.writes !== to.writes || from.title === PLACEHOLDER_TITLE) &&
    !from.editing &&
    !to.editing;

/** A copy of the title `text` to lay over it. */
const copyOf = (text: HTMLElement): HTMLElement => {
    const copy = document.createElement('span');

    copy.className = `${text.className} ${styles.copy}`;
    copy.textContent = text.textContent;
    copy.setAttribute('aria-hidden', 'true');

    return copy;
};

/** Puts `copy` in the bar, out of its layout, where `box` was on the page. The
 *  bar moves when a title wraps onto another number of lines, so it is measured
 *  with the new title in place. */
const lay = (copy: HTMLElement, box: DOMRect, bar: HTMLElement) => {
    const from = bar.getBoundingClientRect();

    Object.assign(copy.style, {
        top: `${box.top - from.top}px`,
        left: `${box.left - from.left}px`,
        width: `${box.width}px`,
    });
    bar.prepend(copy);
};

// Glyphs may overhang the last line by a pixel or two. A line that is cut off
// overflows by more.
const OVERHANG_PX = 6;

/** Whether the bar has no room for all of the title. */
const isCut = (text: HTMLElement) =>
    text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight + OVERHANG_PX;

const wordsOf = (title: string) => title.split(/\s+/).filter(Boolean);

/** Whether a word spans two lines, as one with a hyphen may. */
const breaksWord = (text: HTMLElement) => {
    const node = text.firstChild;

    if (!node) return false;

    return [...(node.textContent ?? '').matchAll(/\S+/g)].some((word) => {
        const range = document.createRange();

        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);

        return new Set([...range.getClientRects()].map((rect) => rect.top)).size > 1;
    });
};

/** Whether the title shows in full with each word in one piece. Its words then
 *  stand in the same places in a copy that can move them. */
const isWhole = (text: HTMLElement) => !isCut(text) && !breaksWord(text);

/** Puts each word of the title `copy` in an element of its own. */
const split = (copy: HTMLElement): HTMLElement[] => {
    const words = wordsOf(copy.textContent ?? '').map((word) => {
        const element = document.createElement('span');

        element.className = styles.word;
        element.textContent = word;

        return element;
    });

    copy.classList.add(styles.words);
    copy.replaceChildren(...words.flatMap((word, at) => (at ? [' ', word] : [word])));

    return words;
};

/**
 * Animates the top bar's title when a running turn writes a new one. Words both
 * titles hold stay or slide to their new place while the rest fade, and a
 * title with little in common with the last is uncovered from the left. Any
 * other change of the title, and the rename field, end a swap at once. It plays
 * on copies laid over the title, which is hidden until they are done. Renders
 * nothing. A class component, since getSnapshotBeforeUpdate runs before React
 * writes to the DOM and no hook does.
 */
export class TitleSwap extends Component<Props> {
    private copies: HTMLElement[] = [];
    // The animations of the title and the pencil. A copy's animations end when
    // it is removed.
    private own: Animation[] = [];

    getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
        // A title that lands during a swap starts from the one it was showing.
        if (changed(previous, this.props)) {
            this.stop();
        }

        const text = this.props.textRef.current;
        const pencil = this.props.pencilRef.current;
        const bar = text?.parentElement;

        return written(previous, this.props) && text && pencil && bar
            ? {
                  copy: copyOf(text),
                  box: text.getBoundingClientRect(),
                  whole: isWhole(text),
                  pencil: pencil.getBoundingClientRect(),
              }
            : null;
    }

    componentDidUpdate(previous: Props, _state: unknown, snapshot: Snapshot | null) {
        if (snapshot) {
            this.play(snapshot, previous.title);
        }
    }

    componentWillUnmount() {
        this.stop();
    }

    private stop() {
        this.own.forEach((animation) => animation.cancel());
        this.own = [];
        this.copies.forEach((copy) => copy.remove());
        this.copies = [];
    }

    private play({ copy: leaving, box, whole, pencil: from }: Snapshot, last: string) {
        const text = this.props.textRef.current;
        const pencil = this.props.pencilRef.current;
        const bar = text?.parentElement;

        if (!text || !pencil || !bar) return;

        const arriving = copyOf(text);

        lay(arriving, text.getBoundingClientRect(), bar);
        lay(leaving, box, bar);
        this.copies = [leaving, arriving];

        const kept =
            whole && isWhole(text) ? keptWords(wordsOf(last), wordsOf(this.props.title)) : null;
        const easing = getComputedStyle(text).getPropertyValue('--ws-ease').trim() || 'ease-out';
        let lasts: number;

        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            lasts = this.fade(leaving, arriving, pencil);
        } else if (kept) {
            lasts = this.slide(leaving, arriving, pencil, { kept, from, easing });
        } else {
            lasts = this.sweep(leaving, arriving, pencil, easing);
        }

        const hidden = text.animate([{ opacity: 0 }, { opacity: 0 }], { duration: lasts });

        hidden.onfinish = () => this.stop();
        this.own.push(hidden);
    }

    /** Each of these starts one kind of swap and returns how long it lasts. */
    private slide(
        leaving: HTMLElement,
        arriving: HTMLElement,
        pencil: HTMLElement,
        { kept, from, easing }: { kept: (number | null)[]; from: DOMRect; easing: string },
    ): number {
        const before = split(leaving);
        const after = split(arriving);
        const places = before.map((word) => word.getBoundingClientRect());
        const held = new Set(kept);
        const move = (element: HTMLElement, was: DOMRect) => {
            const is = element.getBoundingClientRect();

            return element.animate(
                [
                    { transform: `translate(${was.left - is.left}px, ${was.top - is.top}px)` },
                    { transform: 'none' },
                ],
                {
                    duration: SLIDE_MS,
                    delay: SLIDE_DELAY_MS,
                    easing: SLIDE,
                    fill: 'backwards',
                },
            );
        };

        before.forEach((word, at) => {
            word.animate(held.has(at) ? [{ opacity: 0 }, { opacity: 0 }] : { opacity: [1, 0] }, {
                duration: DROP_MS,
                easing,
                fill: 'forwards',
            });
        });

        let added = 0;

        after.forEach((word, at) => {
            const was = kept[at];

            if (was !== null) {
                move(word, places[was]);

                return;
            }

            word.animate(
                [
                    { opacity: 0, filter: BLUR },
                    { opacity: 1, filter: 'blur(0)' },
                ],
                {
                    duration: WORD_MS,
                    delay: WORD_DELAY_MS + added * WORD_STEP_MS,
                    easing,
                    fill: 'backwards',
                },
            );
            added += 1;
        });
        this.own.push(move(pencil, from));

        return Math.max(
            SLIDE_DELAY_MS + SLIDE_MS,
            added ? WORD_DELAY_MS + (added - 1) * WORD_STEP_MS + WORD_MS : 0,
        );
    }

    private sweep(
        leaving: HTMLElement,
        arriving: HTMLElement,
        pencil: HTMLElement,
        easing: string,
    ): number {
        const width = arriving.getBoundingClientRect().width;
        const duration = Math.min(SWEEP_MAX_MS, Math.max(SWEEP_MIN_MS, width * SWEEP_MS_PER_PX));

        leaving.animate({ opacity: [1, 0] }, { duration: OUT_MS, easing, fill: 'forwards' });
        arriving.classList.add(styles.sweep);
        arriving.animate(
            { maskPosition: ['100% 0', '0% 0'] },
            { duration, delay: SWEEP_DELAY_MS, easing: SWEEP, fill: 'backwards' },
        );

        const delay = SWEEP_DELAY_MS + duration * 0.75;

        this.own.push(
            pencil.animate(
                { opacity: [0, 1] },
                { duration: PENCIL_MS, delay, easing, fill: 'backwards' },
            ),
        );

        return Math.max(SWEEP_DELAY_MS + duration, delay + PENCIL_MS);
    }

    private fade(leaving: HTMLElement, arriving: HTMLElement, pencil: HTMLElement): number {
        const enter: KeyframeAnimationOptions = {
            duration: STILL_IN_MS,
            delay: OUT_MS,
            easing: 'ease',
            fill: 'backwards',
        };

        leaving.animate(
            { opacity: [1, 0] },
            { duration: OUT_MS, easing: 'ease', fill: 'forwards' },
        );
        arriving.animate({ opacity: [0, 1] }, enter);
        this.own.push(pencil.animate({ opacity: [0, 1] }, enter));

        return OUT_MS + STILL_IN_MS;
    }

    render() {
        return null;
    }
}
