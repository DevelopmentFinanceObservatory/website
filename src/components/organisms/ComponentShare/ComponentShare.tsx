import classNames from 'classnames';
import Image from 'next/image';
import type { CSSProperties, ReactNode } from 'react';

import { type Component, hasDrawing, isDrawn } from '@/lib/components/client';
import { boardOf } from '@/lib/components/pageBoard';
import { sharedComponentBundleHref, sharedComponentCsvHref } from '@/lib/components/paths';
import type { Widget } from '@/lib/chat/widgets';
import type { ComponentKindKnown } from '@/lib/search/v2/types';
import { columnReader } from '@/lib/search/v2/view';
import { keptUntil, warningSentences } from '@/lib/search/v2/warnings';
import { shownUnit } from '@/lib/studio/statFace';
import { widgetTitle } from '@/lib/studio/widgetTitle';
import { httpUrl } from '@/lib/structuredData';

import { aboutId, cardId } from './cardIds';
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
const Rows = ({ rows }: { rows: Component['rows'] }) => {
    const named = rows.some((row) => typeof row.stat_var_label === 'string');
    const columns = [...new Set(rows.flatMap(Object.keys))].filter(
        (column) => column !== (named ? 'stat_var' : 'stat_var_label'),
    );
    const variable = columnReader(rows, 'stat_var_label');
    const text = (row: Component['rows'][number], column: string) => {
        if (column === 'stat_var_label') return cell(variable(row));

        const value = row[column];

        return column === 'unit' && typeof value === 'string'
            ? shownUnit(value, typeof row.value === 'number' ? row.value : undefined)
            : cell(value);
    };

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
                    {rows.map((row, index) => (
                        <tr key={index}>
                            {columns.map((column) => (
                                <td key={column}>{text(row, column)}</td>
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

type ItemWarnings = Pick<Component, 'warnings'>;

const isKeeping = ({ code }: Component['warnings'][number]): boolean => code === 'not_kept';

// A page and its cards with how long the data is kept said once. The page's own warning can give no
// day where its cards' do, so it goes unless it gives a day that no card gives. Where several data
// cards all say the same, the page says it for them, and otherwise each keeps its own sentence.
const withKeepingOnce = (page: Component): Component => {
    const cards = page.items.filter((item) => typeof item !== 'string');
    const keeping = ({ warnings }: ItemWarnings) => warnings.filter(isKeeping);
    const others = <T extends ItemWarnings>(of: T): T => ({
        ...of,
        warnings: of.warnings.filter((warning) => !isKeeping(warning)),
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

// The title the card itself draws, its own or its drawing's.
const titleOf = ({ title, chart }: Component): string =>
    title || (chart && widgetTitle(chart)) || '';

// What a card says beside its drawing: its warnings, when its version was first served, the rows of a
// drawing that could not be read, its files and its versions.
const Facts = ({ component, share, slot }: CardProps) => {
    const { since, history, versionDataHref } = component;
    const version = component.drawnVersion ?? component.sourceVersion;
    const bundle =
        versionDataHref && version
            ? sharedComponentBundleHref(share, component, version, slot)
            : null;
    // A table or file short of rows would read as whole, so neither is offered.
    const short = component.droppedRows > 0;
    const csv =
        version && component.rows.length && !short
            ? sharedComponentCsvHref(share, component, version, slot)
            : null;

    return (
        <>
            <Warnings warnings={component.warnings} />
            {since && (
                <p>
                    Served since <time dateTime={since}>{since.slice(0, 10)}</time>
                </p>
            )}
            {!component.chart && short && (
                <p>The data for this card could not be read in full, so its rows are not shown.</p>
            )}
            {!component.chart && !short && hasDrawing(component) && (
                <p>
                    {component.rows.length > 0
                        ? 'This card could not be loaded in full. Its values are listed here.'
                        : 'This card could not be loaded.'}
                </p>
            )}
            {!component.chart && !short && component.rows.length > 0 && (
                <Rows rows={component.rows} />
            )}
            {(csv || bundle) && (
                <ul className={styles.downloads}>
                    {csv && (
                        <li>
                            <a href={csv} download>
                                Download data (CSV)
                            </a>
                        </li>
                    )}
                    {bundle && (
                        <li>
                            <a href={bundle} download>
                                Download version bundle
                            </a>
                        </li>
                    )}
                </ul>
            )}
            {history.length > 1 && (
                <details>
                    <summary>Version history</summary>
                    <ul>
                        {history.map(({ version, since: firstServed }, index) => (
                            <li key={`${version}:${firstServed}:${index}`}>
                                <time dateTime={firstServed}>{firstServed.slice(0, 10)}</time> ·{' '}
                                {version}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </>
    );
};

// `rowsShown` is the rows a table opens at when the page's author set them.
const Card = ({ component, share, slot, rowsShown }: CardProps & { rowsShown?: number }) => {
    const { id, kind, imageHref } = component;
    const title = titleOf(component);
    const known = KNOWN_KINDS.has(kind);
    // The image draws a chart as its kind, so one shown another way falls back to its rows.
    const charted = (kind === 'line' || kind === 'bar') && (component.view ?? kind) === kind;
    const image = charted || !known ? imageHref : null;
    const citeHref = httpUrl(component.citeAs);

    return (
        <section className={styles.card}>
            {/* Studio's card draws its title as text, so its heading is for screen readers. */}
            {title && <h2 className={component.chart ? styles.srOnly : undefined}>{title}</h2>}
            {component.text && <p className={styles.text}>{component.text}</p>}
            {citeHref && (
                <p className={styles.text}>
                    <a href={citeHref}>{component.citeAs}</a>
                </p>
            )}
            {component.chart && (
                <SharedCard widget={component.chart} view={component.view} rowsShown={rowsShown} />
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
            <Facts component={component} share={share} slot={slot} />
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

const UNAVAILABLE = 'This component is unavailable.';

// The cards of a page as the Studio board draws them, or null for a page with a card the board has
// no form for, such as a citation or bare rows.
const boardCardsOf = (items: Component['items']): BoardCards | null => {
    const cards: BoardCards = { widgets: [], titles: {}, notes: {}, views: {}, unavailable: {} };

    for (const [index, item] of items.entries()) {
        const id = cardId(index);
        const blank: Widget = { kind: 'table', id, title: '', columns: [], rows: [] };

        if (typeof item === 'string') {
            cards.widgets.push(blank);
            cards.unavailable[id] = UNAVAILABLE;
            continue;
        }

        const title = titleOf(item);

        cards.titles[id] = title;

        if (item.kind === 'note') {
            cards.widgets.push({ kind: 'text', id, title, body: item.text ?? '' });
            continue;
        }

        if (!hasDrawing(item)) return null;
        if (item.text) cards.notes[id] = item.text;
        if (item.view) cards.views[id] = `chart-${item.view}`;
        if (item.chart) {
            cards.widgets.push({ ...item.chart, id });
        } else {
            cards.widgets.push(blank);
            cards.unavailable[id] = 'This card could not be loaded.';
        }
    }

    return cards;
};

const Items = ({ items, share }: { items: Component['items']; share: Component }) =>
    items.map((item, index) =>
        typeof item === 'string' ? (
            <p key={index}>{UNAVAILABLE}</p>
        ) : (
            <Card
                key={`${item.id}:${index}`}
                component={item}
                share={share}
                slot={index + 1}
                rowsShown={share.layout?.[index]?.rows_shown}
            />
        ),
    );

// The board draws no card's facts, so they stand under it, a section for each data card.
const About = ({ items, share }: { items: Component['items']; share: Component }) =>
    items.map((item, index) =>
        typeof item === 'string' || item.kind === 'note' ? null : (
            <section
                key={index}
                id={aboutId(cardId(index))}
                tabIndex={-1}
                className={classNames(styles.card, styles.about)}
            >
                <h2>{titleOf(item)}</h2>
                <Facts component={item} share={share} slot={index + 1} />
            </section>
        ),
    );

const Page = ({ component }: { component: Component }) => {
    const { warnings, items } = withKeepingOnce(component);
    const cards = component.layout && boardCardsOf(items);
    const board = component.layout && cards && boardOf(component.layout, cards.widgets);
    const column = <Items items={items} share={component} />;

    return (
        <Frame component={component} cols={cards && board ? board.cols : null}>
            <h1>{component.title ?? 'Shared page'}</h1>
            {component.text && <p className={styles.text}>{component.text}</p>}
            <Warnings warnings={warnings} />
            {cards && board ? (
                <SharedBoard
                    cards={cards}
                    board={board}
                    column={column}
                    about={<About items={items} share={component} />}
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

export const ComponentShare = ({ component }: { component: Component }) =>
    component.kind === 'page' ? (
        <Page component={component} />
    ) : (
        <Frame component={component}>
            <Card component={component} share={component} />
        </Frame>
    );
