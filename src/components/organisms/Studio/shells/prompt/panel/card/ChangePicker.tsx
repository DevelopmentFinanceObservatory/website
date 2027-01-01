import { type ReactNode, useEffect, useRef } from 'react';

import styles from './CardPage.module.scss';

import Button from '@/components/atoms/Button/Button';

type ChangePickerProps = {
    id: string;
    rowKey: string;
    label: string;
    canApply: boolean;
    onApply: () => void;
    onCancel: () => void;
    /** The choices. The element with `data-pick-focus` takes focus when the picker opens. */
    children: ReactNode;
};

const ChangePicker = ({
    id,
    rowKey,
    label,
    canApply,
    onApply,
    onCancel,
    children,
}: ChangePickerProps) => {
    const boxRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const box = boxRef.current;
        const target =
            box?.querySelector<HTMLElement>('[data-pick-focus]') ??
            box?.querySelector<HTMLElement>('input, select, button');

        target?.focus({ preventScroll: true });

        // Brings the frame into the panel's view, and once more when it first changes size (a
        // places list that loads). After that a reader who scrolls on is not pulled back. The
        // pinned back row hides the first rows of the scroller's content, and the foot fade the
        // last 40 px.
        const scroller = box?.closest<HTMLElement>('[data-sp-scroll]');
        const pinned = scroller?.querySelector<HTMLElement>('[data-sp-backrow]');

        if (!box || !scroller) return;

        const reveal = () => {
            const frame = scroller.getBoundingClientRect();
            const at = box.getBoundingClientRect();
            const top = frame.top + (pinned?.offsetHeight ?? 0);
            const foot = frame.bottom - 44;

            if (at.top < top) scroller.scrollTop += at.top - top;
            else if (at.bottom > foot) {
                scroller.scrollTop += Math.min(at.bottom - foot, at.top - top);
            }
        };
        let sizes = 0;
        const watch = new ResizeObserver(() => {
            // The first report is the frame as it opened, which the reveal below has just shown.
            sizes += 1;

            if (sizes < 2) {
                return;
            }

            reveal();
            watch.disconnect();
        });

        const events = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'input'] as const;
        const stop = () => watch.disconnect();

        reveal();
        watch.observe(box);

        for (const name of events) scroller.addEventListener(name, stop, { passive: true });

        return () => {
            watch.disconnect();

            for (const name of events) scroller.removeEventListener(name, stop);
        };
    }, []);

    return (
        <div
            ref={boxRef}
            id={id}
            className={styles.picker}
            role="group"
            aria-label={`Change ${label}`}
            data-sp-picker={rowKey}
        >
            {children}
            <div className={styles.pickerFoot}>
                <Button variant="bordered" small data-sp-pickcancel onClick={onCancel}>
                    Cancel
                </Button>
                <Button
                    variant="dark"
                    small
                    disabled={!canApply}
                    data-sp-pickapply
                    onClick={onApply}
                >
                    Apply
                </Button>
            </div>
        </div>
    );
};

export default ChangePicker;
