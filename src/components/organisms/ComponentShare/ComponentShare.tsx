import classNames from 'classnames';
import Image from 'next/image';
import type { CSSProperties, ReactNode } from 'react';

import { CanvasNote } from '@/components/organisms/Studio/canvas/LiveNote';
import {
    type Component,
    componentRecordOf,
    hasDrawing,
    isDrawn,
    type ItemFault,
} from '@/lib/components/client';
import { boardOf } from '@/lib/components/pageBoard';
import {
    sharedComponentBundleHref,
    sharedComponentCsvHref,
    sharedComponentFileHref,
} from '@/lib/components/paths';
import { drawnTitle, type SharedWidget } from '@/lib/components/shareChart';
import { creditedNames, sourceLine, type Widget, withoutExpiry } from '@/lib/chat/widgets';
import type { ComponentKindKnown } from '@/lib/search/v2/types';
import { DATASET_FORMATS } from '@/lib/search/searchClient';
import { columnReader } from '@/lib/search/v2/view';
import { keptUntil, warningSentences } from '@/lib/search/v2/warnings';
import { cardFileName } from '@/lib/studio/cardDownload';
import { cardDataDates, dataThroughText } from '@/lib/studio/dataThrough';
import { cardDescription, legacySources } from '@/lib/studio/infoPanel';
import { isStaleCanvas, liveNote, refusedUpdateText, staleText } from '@/lib/studio/liveCards';
import { type Figure, figureCell, shownUnit } from '@/lib/studio/statFace';
import { cellText } from '@/lib/studio/tableView';
import { httpUrl } from '@/lib/structuredData';

import { type FileLink, FileLinks } from './FileLinks';
import { type BoardCards, SharedBoard } from './SharedBoard';
import { SharedCard } from './SharedCard';
import styles from './ComponentShare.module.scss';

// The kinds a card shows by its own members. A kind outside them is one this site does not know,
// which the API gives as an image, or as its id alone.
const KNOWN_KINDS: ReadonlySet<string> = new Set([
    'line',
    'bar',
    'key_number',
    'table',
    'note',
    'source',
    'page',
    'citation',
] satisfies ComponentKindKnown[]);

const cell = (value: unknown) =>
    value === null || value === undefined
        ? ''
        : typeof value === 'string'
          ? value
          : JSON.stringify(value);

// The variable shows once: by its name, with its id beside a name two variables share, and by its
// id in a row that has no name.
export const rowTable = (
    rows: Component['rows'],
): { columns: string[]; cells: (string | Figure)[][] } => {
    const named = rows.some((row) => typeof row.stat_var_label === 'string');
    const columns = [...new Set(rows.flatMap(Object.keys))].filter(
        (column) => column !== (named ? 'stat_var' : 'stat_var_label'),
    );
    const variable = columnReader(rows, 'stat_var_label');
    const text = (row: Component['rows'][number], column: string) => {
        if (column === 'stat_var_label') return variable(row) ?? '';

        const value = row[column];

        if (column === 'value' && typeof value === 'number') {
            return figureCell(value, typeof row.unit === 'string' ? row.unit : null, 'exact');
        }

        return column === 'unit' && typeof value === 'string'
            ? (shownUnit(value, typeof row.value === 'number' ? row.value : undefined) ?? '')
            : cell(value);
    };

    return { columns, cells: rows.map((row) => columns.map((column) => text(row, column))) };
};

const Rows = ({ rows }: { rows: Component['rows'] }) => {
    const { columns, cells } = rowTable(rows);

    return (
        <div className={styles.rows}>
            <table>
                <thead>
                    <tr>
                        {columns.map((column) => (
                            <th key={column} scope="col">
                                {column}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {cells.map((row, index) => (
                        <tr key={index}>
                            {row.map((value, at) => (
                                <td key={columns[at]}>{cellText(value)}</td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};

const Warnings = ({ warnings }: Pick<Component, 'warnings'>) =>
    warnings.length > 0 && (
        <ul className={styles.warnings} aria-label="Warnings">
            {warningSentences(warnings).map((sentence) => (
                <li key={sentence}>{sentence}</li>
            ))}
        </ul>
    );

const isKeeping = ({ code }: Component['warnings'][number]): boolean => code === 'not_kept';

// A page and its cards with how long the data is kept said once. The page's own warning can give no
// day where its cards' do, so it goes unless it gives a day that no card gives. Where several data
// cards all say the same, the page says it for them, and otherwise each keeps its own sentence.
const withKeepingOnce = (page: Component): Component => {
    const cards = page.items.filter((item) => typeof item !== 'string');
    const keeping = ({ warnings }: Component) => warnings.filter(isKeeping);
    const others = (of: Component): Component => ({
        ...of,
        warnings: of.warnings.filter((warning) => !isKeeping(warning)),
        chart: of.chart && withoutExpiry(of.chart),
    });
    const own = keeping(page);
    const stating = cards.filter((card) => keeping(card).length > 0);
    const said = stating.flatMap(keeping);
    const sentences = warningSentences(said);

    if (stating.length === 0) return page;
    if (keptUntil(own) && !warningSentences(own).every((each) => sentences.includes(each))) {
        return page;
    }

    const alike =
        stating.length > 1 &&
        sentences.length === 1 &&
        cards.every((card) => !isDrawn(card.kind) || stating.includes(card));

    return alike
        ? {
              ...page,
              warnings: [...others(page).warnings, said[0]!],
              items: page.items.map((item) => (typeof item === 'string' ? item : others(item))),
          }
        : others(page);
};

type CardProps = { component: Component; share: Component; slot?: number };

const Since = ({ since }: { since: string }) => <time dateTime={since}>{since.slice(0, 10)}</time>;

// The files a Studio card offers: the CSV of the rows drawn, and the version's own files.
const Downloads = ({ component, share, slot, of }: CardProps & { of: string }) => {
    const version = component.drawnVersion ?? component.sourceVersion;

    if (!version) return null;

    // By the page's id, since its code redirects and each hop counts against the reader's allowance.
    const page = { id: share.id, revision: share.revision };
    const drawing = [page, component, version, slot] as const;
    const link = (
        name: string,
        href: string,
        options: Parameters<typeof cardFileName>[1],
    ): FileLink => ({
        name,
        href,
        format: options.format,
        fileName: cardFileName(
            { component_id: component.id, revision: component.revision },
            options,
        ),
    });
    // A table or file short of rows would read as whole, so neither is offered.
    const whole = component.rows.length > 0 && component.droppedRows === 0;
    const files = [
        ...DATASET_FORMATS.flatMap(({ id: format, label }) =>
            (format === 'csv' ? whole : component.versionDataHref)
                ? link(
                      `Data (${label})`,
                      format === 'csv'
                          ? sharedComponentCsvHref(...drawing)
                          : sharedComponentFileHref(format, ...drawing),
                      { format, bundle: false },
                  )
                : [],
        ),
        ...(component.versionDataHref
            ? [
                  link('Version bundle', sharedComponentBundleHref(...drawing), {
                      format: 'csv',
                      bundle: true,
                  }),
              ]
            : []),
    ];

    return files.length > 0 && <FileLinks files={files} of={of} />;
};

const hasHistory = ({ history }: Component): boolean => history.length > 1;

const History = ({ history }: Pick<Component, 'history'>) => (
    <details>
        <summary>Version history</summary>
        <ul>
            {history.map(({ version, since }, index) => (
                <li key={`${version}:${since}:${index}`}>
                    <Since since={since} /> · {version}
                </li>
            ))}
        </ul>
    </details>
);

/** The date, files and versions of a card, in a line. */
export const CardFiles = (props: CardProps & { of: string }) => {
    const { component } = props;

    return (
        <div className={styles.facts}>
            {component.since && (
                <p>
                    Served since <Since since={component.since} />
                </p>
            )}
            <Downloads {...props} />
            {hasHistory(component) && <History history={component.history} />}
        </div>
    );
};

// What stands in for the drawing of a card whose drawing was not read: why, and its rows.
const Undrawn = ({ component }: { component: Component }) => {
    if (component.chart) return null;
    if (component.droppedRows > 0) {
        return <p>The data for this card could not be read in full, so its rows are not shown.</p>;
    }

    return (
        <>
            {hasDrawing(component) && (
                <p>
                    {component.rows.length > 0
                        ? 'This card could not be loaded in full. Its values are listed here.'
                        : 'This card could not be loaded.'}
                </p>
            )}
            {component.rows.length > 0 && <Rows rows={component.rows} />}
        </>
    );
};

// `chart` with the sources its More Info lists: each name it credits, once. A described card lists
// those of its description.
const withSources = (chart: SharedWidget): SharedWidget => {
    const { info } = chart;

    if (!info || cardDescription(info)) return chart;

    const listed = legacySources(info);
    const names = creditedNames(chart);
    const first = sourceLine(info)?.first;
    const sources = (names.length > 0 || !first ? names : [first]).map(
        (name) =>
            listed.find((source) => source.name === name) ?? {
                id: null,
                name,
                licence: null,
                url: null,
                retrieved: null,
            },
    );

    return { ...chart, info: { ...info, sources } };
};

const throughOf = (cards: readonly Component[]): string | null =>
    dataThroughText(cards.map(({ chart }) => cardDataDates(chart?.info).dataThrough));

// What is said of `cards`, each of which may not be the latest, in the words of the live note of a
// Studio canvas, with the period their data runs through.
const staleTextOf = (cards: readonly Component[]): string => staleText(throughOf(cards));

// Why a later version of a card was not used, for a cause this site has words for, or null. A warning
// of the version drawn names the same cause where its own figures have the fault.
export const refusedLineOf = ({ chart, staleReason, warnings }: Component): string | null =>
    refusedUpdateText(staleReason, {
        through: cardDataDates(chart?.info).dataThrough,
        alsoShown: warnings.some(({ params }) => params?.cause === staleReason),
    });

// What a stale card says of itself.
const staleLineOf = (card: Component): string => refusedLineOf(card) ?? staleTextOf([card]);

// A line on how current the data is.
const DataNote = ({ children, stale = true }: { children: string; stale?: boolean }) => (
    <p className={styles.stale}>
        <CanvasNote stale={stale} className={styles.staleLine}>
            {children}
        </CanvasNote>
    </p>
);

const drawnCards = (share: Component): Component[] =>
    (share.kind === 'page' ? share.items : [share])
        .filter((item) => typeof item !== 'string')
        .filter(({ kind }) => isDrawn(kind));

/** The line a live share says once of its cards that follow their data, above them on its page and
 *  under them in its embed, and whether all of those may be out of date. Null where no card follows
 *  its data. */
export const liveLineOf = (share: Component): { text: string; stale: boolean } | null => {
    const cards = drawnCards(share).filter((card) => card.drawnVersion && !card.sourceVersion);

    if (componentRecordOf(share).mode !== 'live' || cards.length === 0) return null;

    const live = {
        createdAt: share.createdAt,
        states: Object.fromEntries(
            cards.map((_, at) => [at, { status: 'ready', outcome: 'page' } as const]),
        ),
        served: Object.fromEntries(
            cards.map(({ stale }, at) => [
                at,
                { freshness: stale ? ('stale' as const) : ('current' as const) },
            ]),
        ),
    };

    return { text: liveNote(live, throughOf(cards)), stale: isStaleCanvas(live) };
};

const LiveLine = ({ line }: { line: ReturnType<typeof liveLineOf> }) =>
    line && <DataNote stale={line.stale}>{line.text}</DataNote>;

// The data cards of a share when it says once, above them, that they may not be the latest: several,
// or those of a share with a live line, every one of them stale and none for a cause of its own.
// Otherwise null, and each stale card says it itself.
const staleTogether = (share: Component): Component[] | null => {
    const cards = drawnCards(share);

    return cards.length > (liveLineOf(share) ? 0 : 1) &&
        cards.every((card) => card.stale && !refusedLineOf(card))
        ? cards
        : null;
};

// `rowsShown` is the rows a table opens at when the page's author set them, and `staleAbove` whether
// the page says above that the card may not be the latest.
const Card = ({
    component,
    share,
    slot,
    rowsShown,
    staleAbove = false,
}: CardProps & { rowsShown?: number; staleAbove?: boolean }) => {
    const { id, kind, imageHref } = component;
    const title = drawnTitle(component);
    const known = KNOWN_KINDS.has(kind);
    // The image draws a chart as its kind, so one shown another way falls back to its rows.
    const charted = (kind === 'line' || kind === 'bar') && (component.view ?? kind) === kind;
    const image = charted || !known ? imageHref : null;
    const citeHref = httpUrl(component.citeAs);

    return (
        <section className={styles.card}>
            {/* Studio's card draws its title as text, so its heading is for screen readers. */}
            {title && <h2 className={component.chart ? styles.srOnly : undefined}>{title}</h2>}
            {/* The author's words on a drawn card stand in its foot, as on the board. */}
            {!component.chart && component.text && <p className={styles.text}>{component.text}</p>}
            {citeHref && (
                <p className={styles.text}>
                    <a href={citeHref}>{component.citeAs}</a>
                </p>
            )}
            {component.chart && (
                <SharedCard
                    title={title}
                    widget={component.chart}
                    note={component.text}
                    staleLine={component.stale ? staleLineOf(component) : null}
                    staleAbove={staleAbove}
                    view={component.view}
                    rowsShown={rowsShown}
                />
            )}
            {!component.chart && image && (
                <Image
                    src={image}
                    alt={component.title ?? (known ? 'Chart' : id)}
                    width={960}
                    height={540}
                    unoptimized
                />
            )}
            {!known && !image && <p>{id}</p>}
            {!component.chart?.info && <Warnings warnings={component.warnings} />}
            {component.stale && !staleAbove && !component.chart && (
                <DataNote>{staleLineOf(component)}</DataNote>
            )}
            <Undrawn component={component} />
            {kind !== 'note' && (
                <CardFiles component={component} share={share} slot={slot} of={title} />
            )}
        </section>
    );
};

// Whether the page shows one key number and nothing else.
const isLoneNumber = ({ kind, items }: Component): boolean => {
    const [only, ...others] = items;

    return (
        kind === 'key_number' ||
        (others.length === 0 && typeof only === 'object' && only.kind === 'key_number')
    );
};

// The id on the board of a page's item at `index`.
export const cardId = (index: number): string => `card-${index + 1}`;

// `component` with the widget each of its cards draws, which the column and the board both take, so
// the browser is sent one of each. An item's widget has the item's id on the board.
export const withWidgets = (component: Component): Component => ({
    ...component,
    chart: component.chart && withSources(component.chart),
    items: component.items.map((item, index) =>
        typeof item === 'string' || !item.chart
            ? item
            : { ...item, chart: { ...withSources(item.chart), id: cardId(index) } },
    ),
});

const UNAVAILABLE = 'This component is unavailable.';

/** What stands in for an item served as an id, by its `problem`. A withdrawn, private or unknown item
 *  has one sentence, since a reader may not learn which it is. */
const unavailableText = (problem: ItemFault | undefined): string => {
    if (problem?.retryable) return 'This card could not be loaded. Try again in a minute.';

    return problem?.code === 'select_limit_exceeded'
        ? 'This card is too large to show here.'
        : UNAVAILABLE;
};

/** The cards of a page as the Studio board draws them. A card the board has no form for, such as a
 *  citation or bare rows, is drawn as the widget `plain` makes of it, or as unavailable when it makes
 *  none. Null for a page with one, without `plain`. */
export const boardCardsOf = (
    { items, problems }: Pick<Component, 'items' | 'problems'>,
    plain?: (item: Component, id: string) => Widget | null,
): BoardCards | null => {
    const cards: BoardCards = {
        widgets: [],
        titles: {},
        notes: {},
        views: {},
        staleLines: {},
        unavailable: {},
    };

    for (const [index, item] of items.entries()) {
        const id = cardId(index);
        const blank: Widget = { kind: 'table', id, title: '', columns: [], rows: [] };

        if (typeof item === 'string') {
            cards.widgets.push(blank);
            cards.unavailable[id] = unavailableText(problems[index]);
            continue;
        }

        const title = drawnTitle(item);

        cards.titles[id] = title;

        if (item.kind === 'note') {
            cards.widgets.push({ kind: 'text', id, title, body: item.text ?? '' });
            continue;
        }

        if (!hasDrawing(item)) {
            if (!plain) return null;

            const widget = plain(item, id);

            cards.widgets.push(widget ?? blank);
            if (!widget) cards.unavailable[id] = UNAVAILABLE;
            continue;
        }

        if (item.text) cards.notes[id] = item.text;
        if (item.view) cards.views[id] = `chart-${item.view}`;

        if (item.stale) cards.staleLines[id] = staleLineOf(item);
        if (item.chart) {
            cards.widgets.push(item.chart);
        } else {
            cards.widgets.push(blank);
            cards.unavailable[id] = 'This card could not be loaded.';
        }
    }

    return cards;
};

type ItemsProps = { items: Component['items']; share: Component; staleAbove: boolean };

const Items = ({ items, share, staleAbove }: ItemsProps) =>
    items.map((item, index) =>
        typeof item === 'string' ? (
            <p key={index}>{unavailableText(share.problems[index])}</p>
        ) : (
            <Card
                key={`${item.id}:${index}`}
                component={item}
                share={share}
                slot={index + 1}
                rowsShown={share.layout?.[index]?.rows_shown}
                staleAbove={staleAbove}
            />
        ),
    );

// A row for each data card on the board, with its files. A card with no More Info has its warnings
// there too, and one the board could not draw its values and whether they may not be the latest.
const DataAndDownloads = ({ items, share, staleAbove }: ItemsProps) => {
    const cards = items.flatMap((item, index) =>
        typeof item === 'string' || item.kind === 'note'
            ? []
            : [
                  {
                      item,
                      slot: index + 1,
                      title: drawnTitle(item) || `Card ${index + 1}`,
                      cautions: item.chart?.info ? [] : warningSentences(item.warnings),
                  },
              ],
    );
    const versions = cards.some(({ item }) => hasHistory(item));

    return (
        cards.length > 0 && (
            <section className={styles.data}>
                <h2>Data and downloads</h2>
                <table>
                    <thead>
                        <tr>
                            <th scope="col">Card</th>
                            <th scope="col">Served since</th>
                            <th scope="col">Downloads</th>
                            {versions && <th scope="col">Versions</th>}
                        </tr>
                    </thead>
                    {cards.map(({ item, slot, title, cautions }) => (
                        <tbody key={slot}>
                            <tr>
                                <th scope="row">{title}</th>
                                <td>{item.since && <Since since={item.since} />}</td>
                                <td>
                                    <Downloads
                                        component={item}
                                        share={share}
                                        slot={slot}
                                        of={title}
                                    />
                                </td>
                                {versions && (
                                    <td>
                                        {hasHistory(item) && <History history={item.history} />}
                                    </td>
                                )}
                            </tr>
                            {(cautions.length > 0 || !item.chart) && (
                                <tr>
                                    <td colSpan={versions ? 4 : 3}>
                                        {cautions.length > 0 && (
                                            <ul className={styles.cautions} aria-label="Warnings">
                                                {cautions.map((text) => (
                                                    <li key={text}>{text}</li>
                                                ))}
                                            </ul>
                                        )}
                                        {item.stale && !staleAbove && !item.chart && (
                                            <DataNote>{staleLineOf(item)}</DataNote>
                                        )}
                                        <Undrawn component={item} />
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    ))}
                </table>
            </section>
        )
    );
};

const Page = ({ component }: { component: Component }) => {
    const { warnings, items } = withKeepingOnce(component);
    const cards = component.layout && boardCardsOf({ items, problems: component.problems });
    const board = component.layout && cards && boardOf(component.layout, cards.widgets);
    const line = liveLineOf(component);
    const together = staleTogether(component);
    const staleAbove = together !== null;
    const column = <Items items={items} share={component} staleAbove={staleAbove} />;

    return (
        <Frame component={component} cols={cards && board ? board.cols : null}>
            <h1>{component.title ?? 'Shared page'}</h1>
            {component.text && <p className={styles.text}>{component.text}</p>}
            <Warnings warnings={warnings} />
            <LiveLine line={line} />
            {together && !line && <DataNote>{staleTextOf(together)}</DataNote>}
            {cards && board ? (
                <SharedBoard
                    cards={cards}
                    board={board}
                    staleAbove={staleAbove}
                    column={column}
                    data={
                        <DataAndDownloads items={items} share={component} staleAbove={staleAbove} />
                    }
                />
            ) : (
                column
            )}
        </Frame>
    );
};

// `cols` is the width of the page's board in cells, or null for a column.
const Frame = ({
    component,
    cols = null,
    children,
}: {
    component: Component;
    cols?: number | null;
    children: ReactNode;
}) => (
    <article
        className={classNames(
            styles.share,
            cols === null ? isLoneNumber(component) && styles.lone : styles.laidOut,
        )}
        style={cols === null ? undefined : ({ '--cols': cols } as CSSProperties)}
    >
        {children}
    </article>
);

export const ComponentShare = ({ component }: { component: Component }) => {
    const shown = withWidgets(component);

    return shown.kind === 'page' ? (
        <Page component={shown} />
    ) : (
        <Frame component={shown}>
            <LiveLine line={liveLineOf(shown)} />
            <Card component={shown} share={shown} staleAbove={staleTogether(shown) !== null} />
        </Frame>
    );
};
