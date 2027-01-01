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
import { type CardInfo, chartUnit, type ChartWidget } from '@/lib/chat/widgets';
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

// The px of the card's chrome (everything but the plot), and the width the plot gets at
// `widthCells`. A legend that scrolls (an embed's) counts whole, so the embed asks its host for the
// height that shows all of it. Used heights come from computed style: `offsetHeight` rounds, and
// `getBoundingClientRect` takes in the lift transform.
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

const sameShape = (a: PlotShape, b: PlotShape): boolean => {
    if (a.kind === 'ratio' && b.kind === 'ratio') {
        return Math.abs(a.ratio - b.ratio) < 1e-9;
    }

    if (a.kind === 'rows' && b.kind === 'rows') {
        return Math.abs(a.pitch - b.pitch) < 1e-9;
    }

    return a.kind === b.kind;
};

const FORM_FADE: KeyframeAnimationOptions = {
    duration: 200,
    easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
};

// A sparkline has no foot, so its head has the More Info mark, only for a card that has info to
// open, and states under the title the card's cautions and when its data may not be the latest.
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

// A bar or line chart (Chart.js). `scale` is the fluid grid factor, which Chart.js px must follow.
// The card reports the cells it needs through `onFit`. A height it already has (`heightCells`) is
// kept while it fits.
// The shape is the card's `ratio` (a line or vertical bars) or `pitch` (a ranking), held by the
// parent and clamped to its band here. Only a height asked of the card (`ask`, in cells) changes
// it. The card reports the new shape through `onRatio` or `onPitch`, and answers with a settled fit
// that echoes the ask.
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

    // The fit's output, so it stays out of the measuring token: a change here must not ask for
    // another measurement.
    const heightRef = useRef(heightCells);

    useEffect(() => {
        heightRef.current = heightCells;
    }, [heightCells]);

    // The height the card has is kept only at the width of its last measurement, or at the first
    // one, where it is the restored or spawned height. A new width takes the canonical height, so
    // that resizing out and back returns the card to where it started.
    const measuredWidthRef = useRef<number | null>(null);

    // Every length here scales with the cell, so the need in cells is the same at every window
    // width. `layout` is the last one a ranking's chart reported.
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

    // One value per set of measuring inputs. The view is not among them, because a switch remounts
    // the card (CardBody).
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

    // The fade stays under reduced motion: it moves nothing.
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

    const [hiddenSeries, setHiddenSeries] = useState<number[]>([]);

    const [focusedSeries, setFocusedSeries] = useState<number | null>(null);
    const showLegend = !spark && legendShown(widget);

    const toggleSeries = (index: number) =>
        setHiddenSeries((prev) =>
            prev.includes(index) ? prev.filter((other) => other !== index) : [...prev, index],
        );

    // Memoised so that re-renders (drag, pan) hand Chart.js the same object and it never
    // re-evaluates the chart mid-interaction.
    const options = useMemo(
        // Every category keeps its label. Only a dense axis (long year runs), or a ranking in a
        // card too short for its rows, skips some.
        () =>
            buildChartOptions(scale, rows || widget.categories.length > 14, theme, {
                horizontal: widget.horizontal,
                unit: chartUnit(widget) ?? undefined,
                rows,
                fontsReady,
                legend: showLegend,
                spark,
                ordinal: line && widget.ordinal,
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

    // Chart.js marks the canvas `role="img"` and leaves it unnamed, and the card's title is a
    // separate paragraph, so a screen reader needs this description.
    const alt = useMemo(() => chartAlt(widget, !!line), [widget, line]);

    // Long names (WHO, UN) repeat the whole query in every series, so the legend shows what
    // distinguishes them, with the full name on hover.
    const names = useMemo(() => legendLabels(widget.series.map((s) => s.label)), [widget]);

    // A sparkline names its figures only on hover, so a keyboard reaches them through the plot:
    // focus shows the latest point, and the arrow keys step along the points that have a value.
    const [sparkPoint, setSparkPoint] = useState<number | null>(null);
    // The tooltip's text, written into a polite live region once Chart.js has filled the tooltip.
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
                                // A toggle, so its state is announced: off means the series has
                                // left the plot.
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
                {/* Inside the plot, since `cardMetrics` counts every other child of the card as
                    chrome. */}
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
