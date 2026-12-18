'use client';

import { type CSSProperties, useEffect, useRef, useState } from 'react';

import ChartCard from '@/components/organisms/Studio/canvas/cards/ChartCard';
import type { ChartWidget } from '@/lib/chat/widgets';
import { DEFAULT_THEME, deriveTheme, themeVars } from '@/lib/studio/theme';

import styles from './ComponentShare.module.scss';

const theme = deriveTheme(DEFAULT_THEME);
const noop = () => undefined;
const cell = 24;

export const SharedChart = ({ widget }: { widget: ChartWidget }) => {
    const host = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(24);

    useEffect(() => {
        const element = host.current;
        if (!element) return;

        const observer = new ResizeObserver(([entry]) => {
            if (entry) setWidth(Math.max(1, entry.contentRect.width / cell));
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const line = widget.chartType === 'line';

    return (
        <div ref={host} className={styles.chart} style={themeVars(theme) as CSSProperties}>
            <ChartCard
                widget={widget}
                line={line}
                theme={theme}
                scale={1}
                widthCells={width}
                onFit={noop}
                pinned={false}
                title={widget.title}
                view={line ? 'chart-line' : 'chart-bar'}
                viewChoices={[]}
                onPin={noop}
                onRemove={noop}
                onAsk={noop}
                onDownload={null}
                onDownloadImage={null}
                onEdit={noop}
                editLabel=""
                onNote={null}
                onRemoveNote={null}
                onView={noop}
                onShare={null}
                readOnly
            />
        </div>
    );
};
