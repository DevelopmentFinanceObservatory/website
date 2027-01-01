import classNames from 'classnames';
import { useEffect, useRef, useState } from 'react';

import styles from './PromptDock.module.scss';

import { chipAction, chipKey } from '@/lib/studio/chips';
import type { ApplyChoiceSuggestion } from '@/lib/studio/wire';

const useClipped = (ref: React.RefObject<HTMLElement | null>) => {
    const [clipped, setClipped] = useState({ start: false, end: false });

    useEffect(() => {
        const el = ref.current;

        if (!el) {
            return;
        }

        const measure = () =>
            setClipped({
                start: el.scrollLeft > 1,
                end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
            });
        const observer = new ResizeObserver(measure);

        observer.observe(el);
        el.addEventListener('scroll', measure, { passive: true });

        return () => {
            observer.disconnect();
            el.removeEventListener('scroll', measure);
        };
    }, [ref]);

    return clipped;
};

const DockPills = ({
    followups,
    chips,
    onFollowup,
    onChip,
}: {
    followups: string[];
    chips: ApplyChoiceSuggestion[];
    onFollowup: (text: string) => void;
    onChip: (chip: ApplyChoiceSuggestion) => void;
}) => {
    const ref = useRef<HTMLDivElement>(null);
    const clipped = useClipped(ref);

    return (
        <div
            ref={ref}
            className={classNames(
                styles.pills,
                clipped.start && styles.clippedStart,
                clipped.end && styles.clippedEnd,
            )}
            role="group"
            aria-label="Suggested next questions"
        >
            {followups.map((followup, index) => (
                <button
                    key={`${index}:${followup}`}
                    type="button"
                    className={styles.pill}
                    onClick={() => onFollowup(followup)}
                >
                    {followup}
                </button>
            ))}
            {chips.map((chip) => (
                <button
                    key={chipKey(chip)}
                    type="button"
                    className={styles.pill}
                    onClick={() => onChip(chip)}
                >
                    {chipAction(chip)}
                </button>
            ))}
        </div>
    );
};

export default DockPills;
