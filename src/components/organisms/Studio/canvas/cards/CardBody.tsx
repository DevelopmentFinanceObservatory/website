import ChartCard from './ChartCard';
import KeyNumberCard from './KeyNumberCard';
import LivePlaceholder from './LivePlaceholder';
import TableCard from './TableCard';
import TextCard from './TextCard';
import type { CardExtras, FitReport } from './types';
import { type CardView, isSparkline, tableOf } from '../layout';

import type { ChartWidget, Widget } from '@/lib/chat/widgets';
import type { ThemeDerived } from '@/lib/studio/theme';

type CardBodyProps = {
    widget: Widget;
    // The resolved view + the chartable form of the data (see layout.ts).
    view: CardView | null;
    chartSource: ChartWidget | null;
    scale: number;
    theme: ThemeDerived;
    // Every card reports the rows its content needs, with the heights it can
    // take (FitReport). A one-series line view narrower than its readable width
    // draws as a sparkline unless `extras.note` is set (layout's isSparkline).
    widthCells: number;
    // The card's own width when it is drawn narrower (a view narrower than
    // the card); its form follows this width.
    ownWidth?: number;
    // The card's current height in cells, which a chart keeps while it fits.
    heightCells?: number;
    // The height a card opened from a save holds until its first fit, which
    // a table reads for the spare cells under its rows (TableCard).
    loadedCells?: number;
    onFit: (report: FitReport) => void;
    // A chart's plot ratio or a ranking's row pitch when one is set, and
    // where a height asked of the card (`ask`, in cells) reports the shape
    // that gives it (see ChartCard).
    ratio?: number;
    onRatio?: (ratio: number) => void;
    pitch?: number;
    onPitch?: (pitch: number) => void;
    ask?: number;
    // The body rows a table view shows when a count is set, and where a new
    // count is reported (see TableCard). Absent on a read-only sheet, where
    // the count lives in the card.
    shown?: number;
    onShown?: (rows: number, by: 'press' | 'ask') => void;
    extras: CardExtras;
};

/**
 * The card for a widget in its current visualisation. The switcher can
 * re-visualise the card: chart↔table both ways (a table only charts when
 * its data supports it). Keyed by the active view, so switching remounts the
 * card from scratch instead of morphing its guts.
 */
const CardBody = ({
    widget,
    view,
    chartSource,
    scale,
    theme,
    widthCells,
    ownWidth,
    heightCells,
    loadedCells,
    onFit,
    ratio,
    onRatio,
    pitch,
    onPitch,
    ask,
    shown,
    onShown,
    extras,
}: CardBodyProps) => {
    // A live share's data card holds nothing to draw until its refresh
    // answers.
    if (extras.live && extras.live.state.status !== 'ready') {
        return <LivePlaceholder title={extras.title} kind={widget.kind} live={extras.live} />;
    }

    if (widget.kind === 'key_number') {
        return <KeyNumberCard widget={widget} widthCells={widthCells} onFit={onFit} {...extras} />;
    }

    if (widget.kind === 'text') {
        return <TextCard widget={widget} widthCells={widthCells} onFit={onFit} {...extras} />;
    }

    if (view === 'chart-table') {
        return (
            <TableCard
                key={view}
                widget={tableOf(widget)}
                widthCells={widthCells}
                loadedCells={loadedCells}
                onFit={onFit}
                shown={shown}
                onShown={onShown}
                ask={ask}
                {...extras}
            />
        );
    }

    if (view && chartSource) {
        return (
            <ChartCard
                key={view}
                widget={chartSource}
                line={view === 'chart-line'}
                scale={scale}
                theme={theme}
                widthCells={widthCells}
                heightCells={heightCells}
                onFit={onFit}
                ratio={ratio}
                onRatio={onRatio}
                pitch={pitch}
                onPitch={onPitch}
                ask={ask}
                spark={isSparkline(widget, view, ownWidth ?? widthCells, !!extras.note)}
                {...extras}
            />
        );
    }

    // A table whose data can't chart falls back to itself.
    return widget.kind === 'table' ? (
        <TableCard
            widget={widget}
            widthCells={widthCells}
            loadedCells={loadedCells}
            onFit={onFit}
            shown={shown}
            onShown={onShown}
            ask={ask}
            {...extras}
        />
    ) : null;
};

export default CardBody;
