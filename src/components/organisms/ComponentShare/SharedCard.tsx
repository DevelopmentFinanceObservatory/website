'use client';

import { type CSSProperties, useEffect, useRef, useState } from 'react';

import CardBody from '@/components/organisms/Studio/canvas/cards/CardBody';
import type { CardExtras } from '@/components/organisms/Studio/canvas/cards/types';
import { effectiveKind, resolveCardView } from '@/components/organisms/Studio/canvas/layout';
import CardInfoPanel from '@/components/organisms/Studio/modals/CardInfoPanel';
import type { ComponentView } from '@/lib/components/client';
import type { SharedWidget } from '@/lib/components/shareChart';
import { DEFAULT_THEME, deriveTheme, themeVars } from '@/lib/studio/theme';

import styles from './ComponentShare.module.scss';

const theme = deriveTheme(DEFAULT_THEME);
const noop = () => undefined;
const cell = 24;

const READ_ONLY: Omit<CardExtras, 'title' | 'view'> = {
    pinned: false,
    viewChoices: [],
    onPin: noop,
    onRemove: noop,
    onAsk: noop,
    onDownload: null,
    onDownloadImage: null,
    onEdit: noop,
    editLabel: '',
    onNote: null,
    onRemoveNote: null,
    onView: noop,
    onShare: null,
    readOnly: true,
};

export const SharedCard = ({
    title,
    note,
    staleLine,
    staleAbove,
    widget,
    view: picked,
    rowsShown,
}: {
    title: string;
    note: string | null;
    staleLine: string | null;
    staleAbove: boolean;
    widget: SharedWidget;
    view: ComponentView | null;
    rowsShown?: number;
}) => {
    const host = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(24);
    const [infoOpen, setInfoOpen] = useState(false);

    useEffect(() => {
        const element = host.current;
        if (!element) return;

        const observer = new ResizeObserver(([entry]) => {
            if (entry) setWidth(Math.max(1, entry.contentRect.width / cell));
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const { view, chartSource } = resolveCardView(widget, picked ? `chart-${picked}` : undefined);

    const kind = effectiveKind(widget, view ?? undefined);

    return (
        <div
            ref={host}
            data-page=""
            className={kind === 'key_number' ? styles.keyNumber : styles[kind]}
            style={themeVars(theme) as CSSProperties}
        >
            <CardBody
                widget={widget}
                view={view}
                chartSource={chartSource}
                scale={1}
                theme={theme}
                widthCells={width}
                // The readable card at every width: a sparkline has no axes or source.
                ownWidth={0}
                onFit={noop}
                shown={rowsShown}
                extras={{
                    ...READ_ONLY,
                    title,
                    note: note ?? undefined,
                    staleLine: (!staleAbove && staleLine) || undefined,
                    view,
                    onInfo: widget.info ? () => setInfoOpen(true) : null,
                }}
            />
            {widget.info && (
                <CardInfoPanel
                    info={widget.info}
                    widget={null}
                    open={infoOpen}
                    staleLine={staleLine ?? undefined}
                    autoFocus
                    returnFocus={() =>
                        host.current?.querySelector<HTMLElement>('button[title="More Info"]')
                    }
                    onOpenChange={setInfoOpen}
                />
            )}
        </div>
    );
};
