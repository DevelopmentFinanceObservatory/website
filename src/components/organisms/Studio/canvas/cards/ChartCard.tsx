'use client';

import type { Chart as ChartJS } from 'chart.js';
import classNames from 'classnames';
import {
    type FocusEvent,
    type KeyboardEvent,
    useCallback,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
} from 'react';
import { Bar, Line } from 'react-chartjs-2';

import { barDatasets, legendShown, lineDatasets } from '../chart/chartDatasets';
import {
    buildChartOptions,
    checkerPattern,
    type RowsLayout,
    seriesVars,
} from '../chart/chartSetup';
import cardStyles from './Card.module.scss';
import styles from './ChartCard.module.scss';
import CardActions from './CardActions';
import CardChrome, { Cautions, StaleLine } from './CardChrome';
import CardHead from './CardHead';
import type { CardExtras, FitReport } from './types';
import { cardEdges, type Fit, useFittedRows, useFontsReady } from './useFittedRows';

import Icon from '@/components/atoms/Icon/Icon';
import type { CardInfo, ChartWidget } from '@/lib/chat/widgets';
import { chartAlt } from '@/lib/studio/chartAlt';
import {
    CARD_BORDERS,
    clampPitch,
    fittedRows,
    flexRows,
    pitchFloor,
    plotHeight,
    type PlotShape,
    plotShape,
    shapeForRows,
    SPARK_SHAPE,
} from '@/lib/studio/chartFit';
import { tooltipUnit, tooltipValue } from '@/lib/studio/chartValue';
import { faceTextOf } from '@/lib/studio/liveCards';
import { legendLabels } from '@/lib/studio/seriesLabels';
import type { ThemeDerived } from '@/lib/studio/theme';

// The card's chrome in px (its padding, borders, row gaps and every child
// but the plot, each of which keeps its own height whatever the card's) and
// the width the plot gets at `widthCells`. A legend that scrolls (an embed's)
// counts whole, so the embed asks its host for the height that shows all of
// it. The used heights come from
// computed style: fractional px, where offsetHeight rounds to whole px and
// getBoundingClientRect takes in the lift transform. The borders count as a
// share of the cell (CARD_BORDERS), so the figures scale with it.
const cardMetrics = (
    card: HTMLElement,
    plot: HTMLElement | null,
    widthCells: number,
    cell: number,
): { chrome: number; plotWidth: number } => {
    const cs = getComputedStyle(card);
    const borders = CARD_BORDERS * cell;
    let chrome =
        cardEdges(cs, 'vertical').padding +
        borders +
        (parseFloat(cs.rowGap) || 0) * (card.children.length - 1);

    for (const child of card.children) {
        if (child !== plot) {
            const { height, overflowY } = getComputedStyle(child);
            const used = parseFloat(height) || 0;

            chrome += overflowY === 'auto' ? Math.max(used, child.scrollHeight) : used;
        }
    }

    return {
        chrome,
        plotWidth: widthCells * cell - cardEdges(cs, 'horizontal').padding - borders,
    };
};

// Whether two shapes are the same, to a float's noise.
const sameShape = (a: PlotShape, b: PlotShape): boolean => {
    if (a.kind === 'ratio' && b.kind === 'ratio') {
        return Math.abs(a.ratio - b.ratio) < 1e-9;
    }

    if (a.kind === 'rows' && b.kind === 'rows') {
        return Math.abs(a.pitch - b.pitch) < 1e-9;
    }

    return a.kind === b.kind;
};

// The fade a card's body takes when it switches between the readable card
// and the sparkline, over the slot's own size change.
const FORM_FADE: KeyframeAnimationOptions = {
    duration: 200,
    easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
};

// A sparkline's head, which is CardHead's row with the foot's More Info mark
// after the title, since a sparkline has no foot. Like the foot, it shows
// the mark only for a card that has info to open, and it states under the title
// the card's cautions and when its data may not be the latest.
const SparkHead = ({ info, ...extras }: CardExtras & { info?: CardInfo }) => (
    <header className={cardStyles.cardHead} data-drag-handle="">
        <div className={styles.sparkLines}>
            <div className={styles.sparkTitle}>
                <p className={cardStyles.cardTitle}>{extras.title}</p>
                {info && extras.onInfo && (
                    <button
                        type="button"
                        className={styles.sparkInfo}
                        aria-label="More Info about this card"
                        title="More Info"
                        onClick={extras.onInfo}
                    >
                        <Icon name="info" className={styles.sparkInfoIcon} />
                    </button>
                )}
            </div>
            <Cautions cautions={faceTextOf(info).cautions} />
            {extras.staleLine && <StaleLine>{extras.staleLine}</StaleLine>}
        </div>
        <CardActions {...extras} />
    </header>
);

// A bar or line chart (Chart.js) with a clickable legend; `scale` is the
// fluid grid factor — Chart.js px must ride it like everything else.
//
// The card's height follows the chart (lib/studio/chartFit): it measures its
// own chrome, adds the height the plot's shape calls for, and reports the
// cells through `onFit`, with the heights the shape's band allows. A height
// the card already has (`heightCells`) is kept while it fits. The plot then
// takes what the card leaves it, so where the card is not given that height
// (an embed, the landing page) the chart draws in the box it has.
//
// The shape is the card's own `ratio` (a line or vertical bars) or `pitch`
// (a ranking), held by the parent and clamped to its band here. A height
// asked of the card (`ask`, in cells) becomes the shape that gives it. The
// card reports that shape through `onRatio` or `onPitch` and answers with a
// settled fit that echoes the ask. The ask is the only thing that changes the
// shape.
//
// `spark` draws the card as a sparkline, a one-line title over the bare line
// with the hover dot and tooltip. The legend, axes and source foot are left
// out, and the card's menu stays in its head.
const ChartCard = ({
    widget,
    line,
    scale,
    theme,
    widthCells,
    heightCells,
    onFit,
    ratio,
    onRatio,
    pitch,
    onPitch,
    ask,
    spark = false,
    ...extras
}: {
    widget: ChartWidget;
    line?: boolean;
    scale: number;
    theme: ThemeDerived;
    widthCells: number;
    heightCells?: number;
    onFit: (report: FitReport) => void;
    ratio?: number;
    onRatio?: (ratio: number) => void;
    pitch?: number;
    onPitch?: (pitch: number) => void;
    ask?: number;
    spark?: boolean;
} & CardExtras) => {
    const cardRef = useRef<HTMLElement>(null);
    const plotRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<ChartJS<'line'>>(null);

    const shape = useMemo(
        () => (spark ? SPARK_SHAPE : plotShape(widget, !!line, ratio, pitch)),
        [spark, widget, line, ratio, pitch],
    );
    const rows = shape.kind === 'rows';
    const fontsReady = useFontsReady();

    // The card's height in cells, read when it measures. It is the fit's own
    // output, so it stays out of the measuring token. A change here must not
    // ask for another measurement.
    const heightRef = useRef(heightCells);

    useEffect(() => {
        heightRef.current = heightCells;
    }, [heightCells]);

    // The width of this card's last measurement. The height it has is kept
    // only at that width (or at the first measurement, where it is the
    // restored or spawned one). A new width takes the canonical height, so
    // resizing out and back returns the card to where it started.
    const measuredWidthRef = useRef<number | null>(null);

    // Every length here scales with the cell, so the need in cells is the
    // same at every window width. `layout` is the last one a ranking's chart
    // reported.
    const measure = useCallback(
        (card: HTMLElement, cell: number, layout: RowsLayout | null): Fit | null => {
            const plot = plotRef.current;

            // A ranking waits for Chart.js to lay out at the plot's width.
            if (!plot || (rows && (!layout || Math.abs(layout.width - plot.clientWidth) > 1))) {
                return null;
            }

            const { chrome, plotWidth } = cardMetrics(card, plot, widthCells, cell);
            const metrics = { chrome, plotWidth, band: layout?.band ?? 0, cell };
            const sameWidth =
                measuredWidthRef.current == null || measuredWidthRef.current === widthCells;

            measuredWidthRef.current = widthCells;

            if (shape.kind === 'spark') {
                const fit = fittedRows({
                    chrome,
                    plot: plotHeight(shape, metrics),
                    cell,
                    shape,
                    current: sameWidth ? heightRef.current : undefined,
                });

                return {
                    rows: fit,
                    settled: true,
                    shaped: false,
                    flex: { min: fit, max: fit, ideal: fit },
                    asked: ask,
                };
            }

            const floor = pitchFloor(layout?.lines ?? 1);
            const own: PlotShape =
                shape.kind === 'rows' ? { ...shape, pitch: clampPitch(shape.pitch, floor) } : shape;
            const flex = flexRows(own, metrics, floor);

            if (ask != null) {
                const target = shapeForRows(own, ask, metrics, floor);

                if (!sameShape(target, shape)) {
                    if (target.kind === 'ratio') {
                        onRatio?.(target.ratio);
                    } else if (target.kind === 'rows') {
                        onPitch?.(target.pitch);
                    }
                }

                return {
                    rows: fittedRows({
                        chrome,
                        plot: plotHeight(target, metrics),
                        cell,
                        shape: target,
                    }),
                    settled: true,
                    shaped: true,
                    flex,
                    asked: ask,
                };
            }

            const fit = fittedRows({
                chrome,
                plot: plotHeight(own, metrics),
                cell,
                shape: own,
                current: sameWidth ? heightRef.current : undefined,
            });

            return {
                rows: Math.min(Math.max(fit, flex.min), flex.max),
                settled: true,
                shaped: true,
                flex,
            };
        },
        [shape, rows, widthCells, ask, onRatio, onPitch],
    );

    // One value per set of measuring inputs. The view is not among them,
    // because a switch remounts the card (see CardBody). The shape and the
    // ask are, so a new shape measures again and a new ask is answered.
    const token = useMemo(
        () => ({
            widget,
            widthCells,
            shape,
            ask,
            title: extras.title,
            note: extras.note,
            staleLine: extras.staleLine,
            fontsReady,
        }),
        [widget, widthCells, shape, ask, extras.title, extras.note, extras.staleLine, fontsReady],
    );
    const onLayout = useFittedRows({ cardRef, widthCells, token, measure, onFit });

    // The body fades in its new form when the card switches between the
    // readable card and the sparkline. The fade stays under reduced motion:
    // it moves nothing.
    const formRef = useRef(spark);

    useEffect(() => {
        const card = cardRef.current;

        if (formRef.current === spark || !card) {
            return;
        }

        formRef.current = spark;

        for (const child of card.children) {
            child.animate([{ opacity: 0 }, { opacity: 1 }], FORM_FADE);
        }
    }, [spark]);

    // Legend clicks park series here — a hidden series greys its legend
    // entry and drops out of the plot (the scale re-fits live).
    const [hiddenSeries, setHiddenSeries] = useState<number[]>([]);

    // The series the plot's hover names. The legend fades the others' entries.
    const [focusedSeries, setFocusedSeries] = useState<number | null>(null);
    const showLegend = !spark && legendShown(widget);

    const toggleSeries = (index: number) =>
        setHiddenSeries((prev) =>
            prev.includes(index) ? prev.filter((other) => other !== index) : [...prev, index],
        );

    // Memoized so re-renders (drag, pan) hand Chart.js the same object and it
    // never re-evaluates the chart mid-interaction.
    const options = useMemo(
        // Every category keeps its label; only a truly dense axis (long year
        // runs) falls back to skipping, and a ranking in a card too short
        // for its rows.
        () =>
            buildChartOptions(scale, rows || widget.categories.length > 14, theme, {
                horizontal: widget.horizontal,
                unit: widget.unit,
                rows,
                fontsReady,
                legend: showLegend,
                spark,
                ordinal: line && widget.ordinal,
                // Bars start from zero, which the axis of a line can leave out.
                valueAxis: line || widget.chartType === 'bar' ? widget.valueAxis : undefined,
                onLayout,
                onFocus: setFocusedSeries,
                landsOn: line ? 'line' : widget.horizontal ? 'ranking' : undefined,
            }),
        [line, widget, scale, theme, rows, fontsReady, showLegend, spark, onLayout],
    );
    const barData = useMemo(
        () => ({
            labels: widget.categories,
            datasets: barDatasets({
                widget,
                scale,
                theme,
                hidden: hiddenSeries,
                fill: (pair) => checkerPattern(pair, scale),
                rows,
            }),
        }),
        [widget, scale, hiddenSeries, theme, rows],
    );
    const lineData = useMemo(
        () => ({
            labels: widget.categories,
            datasets: lineDatasets({
                widget,
                scale,
                theme,
                hidden: hiddenSeries,
                fill: (pair) => checkerPattern(pair, scale),
            }),
        }),
        [widget, scale, hiddenSeries, theme],
    );

    // What a screen reader is told the canvas shows: Chart.js marks it
    // role="img" and leaves it unnamed, and the card's title is a separate
    // paragraph it never reaches (QA-87).
    const alt = useMemo(() => chartAlt(widget, !!line), [widget, line]);

    // Long names (WHO, UN) repeat the whole query in every series: the
    // legend shows what distinguishes them, the full name stays a hover
    // away (QA-57).
    const names = useMemo(() => legendLabels(widget.series.map((s) => s.label)), [widget]);

    // A sparkline names its figures only on hover, so a keyboard reaches
    // them through the plot: focus shows the latest point, and the arrow
    // keys step along the points that hold a value.
    const [sparkPoint, setSparkPoint] = useState<number | null>(null);
    // The point's line for a screen reader, the tooltip's text written into
    // a polite live region once Chart.js has filled the tooltip.
    const sparkSayRef = useRef<HTMLSpanElement>(null);
    const sparkHintId = useId();
    const values = widget.series[0]?.values ?? [];
    const valued = values.flatMap((value, index) => (value == null ? [] : [index]));

    useEffect(() => {
        const chart = chartRef.current;

        if (!spark || !chart) {
            return;
        }

        const active = sparkPoint == null ? [] : [{ datasetIndex: 0, index: sparkPoint }];

        chart.setActiveElements(active);
        chart.tooltip?.setActiveElements(active, { x: 0, y: 0 });
        chart.update();

        const say = sparkSayRef.current;
        const point = chart.tooltip?.dataPoints?.[0];

        if (say) {
            const unit = tooltipUnit(chart, point?.parsed);

            say.textContent =
                sparkPoint == null || !point
                    ? ''
                    : `${chart.tooltip?.title.join(' ') ?? ''}: ${tooltipValue(chart, point.parsed)}${
                          unit ? ` ${unit}` : ''
                      }`;
        }
    }, [spark, sparkPoint]);

    const stepSpark = (event: KeyboardEvent<HTMLDivElement>) => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        const at = sparkPoint == null ? -1 : valued.indexOf(sparkPoint);
        const next = valued[at + step];

        if (step === 0 || next == null) {
            return;
        }

        event.preventDefault();
        setSparkPoint(next);
    };

    return (
        <article ref={cardRef} className={classNames(cardStyles.card, spark && styles.spark)}>
            {spark ? <SparkHead {...extras} info={widget.info} /> : <CardHead {...extras} />}

            {showLegend && (
                <ul className={styles.legend}>
                    {widget.series.map((s, index) => (
                        <li key={s.label}>
                            <button
                                type="button"
                                title={s.label}
                                // A toggle, so its state is announced: off
                                // means the series has left the plot.
                                aria-pressed={!hiddenSeries.includes(index)}
                                aria-label={`${s.label} — ${
                                    hiddenSeries.includes(index) ? 'show' : 'hide'
                                } this series`}
                                className={classNames(
                                    styles.legendItem,
                                    hiddenSeries.includes(index) && styles.legendOff,
                                    focusedSeries !== null &&
                                        focusedSeries !== index &&
                                        styles.legendDim,
                                )}
                                onClick={() => toggleSeries(index)}
                            >
                                <span
                                    className={styles.legendDot}
                                    style={seriesVars(theme.series, index)}
                                />
                                <span className={styles.legendName}>{names[index]}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            <div
                ref={plotRef}
                className={styles.plot}
                {...(spark && {
                    tabIndex: 0,
                    role: 'group',
                    'aria-label': alt,
                    'aria-describedby': sparkHintId,
                    onFocus: (event: FocusEvent<HTMLDivElement>) => {
                        if (event.currentTarget.matches(':focus-visible')) {
                            setSparkPoint(valued.at(-1) ?? null);
                        }
                    },
                    onBlur: () => setSparkPoint(null),
                    onKeyDown: stepSpark,
                })}
            >
                {line ? (
                    <Line
                        ref={chartRef}
                        data={lineData}
                        options={options}
                        // A sparkline's plot group carries the description.
                        {...(spark ? { 'aria-hidden': true } : { role: 'img', 'aria-label': alt })}
                    />
                ) : (
                    <Bar data={barData} options={options} role="img" aria-label={alt} />
                )}
                {/* Inside the plot, since cardMetrics counts every other
                    child of the card as chrome. */}
                {spark && (
                    <div className={styles.srOnly} data-no-export="">
                        <span id={sparkHintId}>
                            Use the left and right arrow keys to read each value.
                        </span>
                        <span ref={sparkSayRef} aria-live="polite" />
                    </div>
                )}
            </div>
            {!spark && (
                <CardChrome
                    source={widget.source}
                    info={widget.info}
                    onInfo={extras.onInfo}
                    note={extras.note}
                    staleLine={extras.staleLine}
                />
            )}
        </article>
    );
};

export default ChartCard;
