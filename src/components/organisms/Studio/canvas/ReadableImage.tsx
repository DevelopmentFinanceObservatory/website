'use client';

import { Chart } from 'chart.js';
import { useEffect, useEffectEvent, useRef, useState } from 'react';

import CardBody from './cards/CardBody';
import type { CardExtras, FitReport } from './cards/types';
import { type CardView, SPAN_DEFAULT } from './layout';

import type { ChartWidget, Widget } from '@/lib/chat/widgets';
import { downloadCardImage } from '@/lib/studio/cardImage';
import type { ThemeDerived } from '@/lib/studio/theme';

// How long the copy may take to draw before the download is dropped.
const WAIT_MS = 3000;

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export type ReadableImageRequest = {
    widget: Widget;
    view: CardView;
    chartSource: ChartWidget;
    ratio?: number;
    extras: CardExtras;
    name: string;
};

/**
 * Download Image for a card drawn as a sparkline: a copy of the card in its
 * readable form, at the width a new chart arrives at, mounted out of sight,
 * photographed once its chart has drawn, then let go through `onDone`.
 *
 * The copy keeps its fit to itself. Its height and shape answer to no slot,
 * so nothing it measures reaches the board's layout, and it carries no
 * `data-card-id`, so the board's lookups never find it. `onDone` is called
 * once, after the download or after WAIT_MS with nothing downloaded.
 */
const ReadableImage = ({
    request,
    scale,
    theme,
    cell,
    onDone,
}: {
    request: ReadableImageRequest;
    scale: number;
    theme: ThemeDerived;
    cell: number;
    onDone: () => void;
}) => {
    const { widget, view, chartSource, ratio, extras, name } = request;
    const holderRef = useRef<HTMLDivElement>(null);
    const startedRef = useRef(false);
    const [rows, setRows] = useState<number | null>(null);
    const done = useEffectEvent(onDone);

    useEffect(() => {
        const timer = setTimeout(() => {
            if (!startedRef.current) {
                done();
            }
        }, WAIT_MS);

        return () => clearTimeout(timer);
    }, []);

    useEffect(() => {
        const holder = holderRef.current;

        if (rows == null || !holder || startedRef.current) {
            return;
        }

        let cancelled = false;

        const shoot = async () => {
            await document.fonts.ready;
            // One frame for the new height to lay out, one for the card's
            // own observers to answer it. A height change in between cancels
            // this run and starts another.
            await nextFrame();
            await nextFrame();

            const article = holder.querySelector('article');

            if (cancelled || !article) {
                return;
            }

            startedRef.current = true;

            try {
                const canvas = article.querySelector('canvas');
                const chart = canvas ? Chart.getChart(canvas) : undefined;

                // Chart.js eases its first draw in over a second; the PNG
                // takes the finished line at the copy's final size.
                chart?.resize();
                chart?.stop();
                chart?.update('none');
                await downloadCardImage(article, name);
            } finally {
                done();
            }
        };

        void shoot();

        return () => {
            cancelled = true;
        };
    }, [rows, name]);

    const onFit = (report: FitReport) => {
        if (report.settled) {
            setRows(report.rows);
        }
    };

    return (
        <div
            ref={holderRef}
            aria-hidden="true"
            inert
            style={{
                position: 'absolute',
                top: 0,
                left: 0,
                translate: '-100000px 0',
                width: SPAN_DEFAULT.chart.w * cell,
                height: (rows ?? SPAN_DEFAULT.chart.h) * cell,
                pointerEvents: 'none',
            }}
        >
            <CardBody
                widget={widget}
                view={view}
                chartSource={chartSource}
                scale={scale}
                theme={theme}
                widthCells={SPAN_DEFAULT.chart.w}
                onFit={onFit}
                ratio={ratio}
                extras={extras}
            />
        </div>
    );
};

export default ReadableImage;
