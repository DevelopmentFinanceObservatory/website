import { Component, type RefObject } from 'react';

import styles from './TopBar.module.scss';

import { PLACEHOLDER_TITLE } from '@/lib/chat/sessionTitle';

// The outgoing title fades faster than the incoming one, and both blur, so
// the two are never both readable.
const OUT_MS = 140;
const IN_MS = 260;
const BLUR = 'blur(2px)';
const RISE = 'translateY(4px)';
// Under reduced motion nothing blurs, so the incoming title waits this long
// for the outgoing one to fade.
const STILL_DELAY_MS = 40;
// The pencil fades in at its new place once the outgoing title, which may cover
// that place, has mostly gone.
const PENCIL_DELAY_MS = 80;

type Props = {
    title: string;
    // Counts the titles a running turn sent (useCanvasDocument).
    writes: number;
    // The rename field stands in for the title.
    editing: boolean;
    textRef: RefObject<HTMLElement | null>;
    pencilRef: RefObject<HTMLElement | null>;
};

/** The title and pencil as drawn just before React commits a new title. */
type Snapshot = {
    copy: HTMLElement;
    opacity: string;
    filter: string;
    pencilLeft: number;
};

const changed = (from: Props, to: Props) => from.title !== to.title || from.editing !== to.editing;

/** Whether the title changed because a running turn wrote it, or because the
 *  first turn ended without one and the placeholder gives way. */
const written = (from: Props, to: Props) =>
    from.title !== to.title &&
    (from.writes !== to.writes || from.title === PLACEHOLDER_TITLE) &&
    !from.editing &&
    !to.editing;

/**
 * Crossfades the top bar's title when a running turn writes a new one, and
 * fades the pencil in at its new place. Any other change of the title, and the
 * rename field, end a swap at once. Renders nothing. A class component, since
 * no hook runs before React's DOM writes and getSnapshotBeforeUpdate does.
 */
export class TitleSwap extends Component<Props> {
    private leaving: HTMLElement | null = null;
    private texts: Animation[] = [];
    private pencil: Animation | null = null;

    getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
        const text = this.props.textRef.current;
        const pencil = this.props.pencilRef.current;
        const bar = text?.parentElement;

        if (!written(previous, this.props) || !text || !pencil || !bar) {
            return null;
        }

        const copy = text.cloneNode(true);

        if (!(copy instanceof HTMLElement)) {
            return null;
        }

        const from = bar.getBoundingClientRect();
        const box = text.getBoundingClientRect();
        const { opacity, filter } = getComputedStyle(text);

        copy.removeAttribute('title');
        copy.setAttribute('aria-hidden', 'true');
        copy.inert = true;
        copy.classList.add(styles.leaving);
        Object.assign(copy.style, {
            top: `${box.top - from.top}px`,
            left: `${box.left - from.left}px`,
            width: `${box.width}px`,
        });

        return { copy, opacity, filter, pencilLeft: pencil.getBoundingClientRect().left };
    }

    componentDidUpdate(previous: Props, _state: unknown, snapshot: Snapshot | null) {
        if (snapshot) {
            this.play(snapshot);
        } else if (changed(previous, this.props)) {
            this.stop();
        }
    }

    componentWillUnmount() {
        this.stop();
    }

    private stop() {
        this.texts.forEach((animation) => animation.cancel());
        this.texts = [];
        this.pencil?.cancel();
        this.pencil = null;
        this.leaving?.remove();
        this.leaving = null;
    }

    private play({ copy, opacity, filter, pencilLeft }: Snapshot) {
        const text = this.props.textRef.current;
        const pencil = this.props.pencilRef.current;

        if (!text?.parentElement || !pencil) {
            this.stop();

            return;
        }

        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const easing = getComputedStyle(text).getPropertyValue('--ws-ease').trim() || 'ease-out';
        const arrive: KeyframeAnimationOptions = {
            duration: IN_MS,
            easing,
            delay: still ? STILL_DELAY_MS : 0,
            fill: 'backwards',
        };

        // A title that lands before the last one shows takes its place in the
        // running fade, and the text already leaving goes on leaving.
        if (!this.leaving || Number(getComputedStyle(this.leaving).opacity) <= Number(opacity)) {
            this.texts.forEach((animation) => animation.cancel());
            this.leaving?.remove();
            this.leaving = copy;
            text.parentElement.prepend(copy);

            const out = copy.animate(
                still
                    ? [{ opacity }, { opacity: 0 }]
                    : [
                          { opacity, filter },
                          { opacity: 0, filter: BLUR },
                      ],
                { duration: OUT_MS, easing, fill: 'forwards' },
            );

            out.onfinish = () => {
                copy.remove();

                if (this.leaving === copy) {
                    this.leaving = null;
                }
            };
            this.texts = [
                out,
                text.animate(
                    still
                        ? [{ opacity: 0 }, { opacity: 1 }]
                        : [
                              { opacity: 0, filter: BLUR, transform: RISE },
                              { opacity: 1, filter: 'blur(0)', transform: 'none' },
                          ],
                    arrive,
                ),
            ];
        }

        this.pencil?.cancel();
        this.pencil = null;

        if (pencil.getBoundingClientRect().left !== pencilLeft) {
            this.pencil = pencil.animate([{ opacity: 0 }, { opacity: 1 }], {
                duration: IN_MS - PENCIL_DELAY_MS,
                easing,
                delay: PENCIL_DELAY_MS,
                fill: 'backwards',
            });
        }
    }

    render() {
        return null;
    }
}
