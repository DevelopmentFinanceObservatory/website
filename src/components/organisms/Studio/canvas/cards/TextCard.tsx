'use client';

import { useCallback, useRef } from 'react';

import styles from './Card.module.scss';
import CardHead from './CardHead';
import type { CardExtras, FitReport } from './types';
import { cardEdges, contentFit, type Fit, useFittedRows } from './useFittedRows';
import { CONTENT_PAD } from '../layout';

import type { TextWidget } from '@/lib/chat/widgets';

// A user note: title + body, no chrome bar (nothing to source or attribute).
// Its height follows the content: the card measures its natural (unclipped)
// height after layout and asks the sheet for that many cells — no resize.
const TextCard = ({
    widget,
    widthCells,
    onFit,
    ...extras
}: {
    widget: TextWidget;
    widthCells: number;
    onFit: (report: FitReport) => void;
} & CardExtras) => {
    const cardRef = useRef<HTMLElement>(null);
    const innerRef = useRef<HTMLDivElement>(null);

    const measure = useCallback((card: HTMLElement, cell: number): Fit | null => {
        const inner = innerRef.current;

        if (!inner) {
            return null;
        }

        const edges = cardEdges(getComputedStyle(card), 'vertical');
        const chrome = edges.padding + edges.border;
        // offsetHeight, NOT getBoundingClientRect (the lift transform
        // inflates the bounding box). A fifth of a cell of slack absorbs
        // fluid rounding.
        const need = (inner.offsetHeight + chrome) / cell;

        const rows = Math.max(1, Math.ceil(need - 0.2));

        return contentFit(rows, rows + CONTENT_PAD);
    }, []);

    // Measured on mount and whenever the text, the title or the width changes,
    // since the board waits for a report at each width it draws the card at.
    useFittedRows({
        cardRef,
        widthCells,
        token: `${widthCells}\u0000${extras.title}\u0000${widget.body}`,
        measure,
        onFit,
    });

    return (
        <article ref={cardRef} className={styles.card}>
            {/* data-card-frame: a press in the gaps between head and body moves the card;
                data-selectable: a mouse press on the body selects its text (cardPress.ts). */}
            <div ref={innerRef} className={styles.textInner} data-card-frame="">
                <CardHead {...extras} />
                <p className={styles.textBody} data-selectable="">
                    {widget.body}
                </p>
            </div>
        </article>
    );
};

export default TextCard;
