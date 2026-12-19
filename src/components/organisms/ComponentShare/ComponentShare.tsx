import Image from 'next/image';

import type { Component } from '@/lib/components/client';
import { sharedComponentBundleHref, sharedComponentCsvHref } from '@/lib/components/paths';

import { SharedChart } from './SharedChart';
import styles from './ComponentShare.module.scss';

const isChart = (component: Component): boolean =>
    component.kind === 'line' || component.kind === 'bar';

const cell = (value: unknown) =>
    value === null || value === undefined
        ? ''
        : typeof value === 'string'
          ? value
          : JSON.stringify(value);

const Rows = ({ rows }: { rows: Component['rows'] }) => {
    const columns = [...new Set(rows.flatMap(Object.keys))];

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
                                <td key={column}>{cell(row[column])}</td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};

const Card = ({
    component,
    share,
    slot,
}: {
    component: Component;
    share: Component;
    slot?: number;
}) => {
    const { imageHref, since, history, versionDataHref } = component;
    const version = component.drawnVersion ?? component.sourceVersion;
    const bundle =
        versionDataHref && version
            ? sharedComponentBundleHref(share, component, version, slot)
            : null;
    const csv =
        version && component.rows.length
            ? sharedComponentCsvHref(share, component, version, slot)
            : null;

    return (
        <section className={styles.card}>
            {component.title && !component.chart && <h2>{component.title}</h2>}
            {component.text && <p className={styles.text}>{component.text}</p>}
            {component.citeAs && <p className={styles.text}>{component.citeAs}</p>}
            {component.chart && <SharedChart widget={component.chart} />}
            {!component.chart && imageHref && isChart(component) && (
                <Image
                    src={imageHref}
                    alt={component.title ?? 'Chart'}
                    width={960}
                    height={540}
                    unoptimized
                />
            )}
            {since && (
                <p>
                    Served since <time dateTime={since}>{since.slice(0, 10)}</time>
                </p>
            )}
            {!component.chart && component.rows.length > 0 && <Rows rows={component.rows} />}
            {(csv || bundle) && (
                <ul className={styles.downloads}>
                    {csv && (
                        <li>
                            <a href={csv}>Download data (CSV)</a>
                        </li>
                    )}
                    {bundle && (
                        <li>
                            <a href={bundle}>Download version bundle</a>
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
        </section>
    );
};

export const ComponentShare = ({ component }: { component: Component }) => (
    <article className={styles.share}>
        {component.kind === 'page' ? (
            <>
                <h1>{component.title ?? 'Shared page'}</h1>
                {component.text && <p className={styles.text}>{component.text}</p>}
                {component.items.map((item, index) =>
                    typeof item === 'string' ? (
                        <p key={index}>This component is unavailable.</p>
                    ) : (
                        <Card
                            key={`${item.id}:${index}`}
                            component={item}
                            share={component}
                            slot={index + 1}
                        />
                    ),
                )}
            </>
        ) : (
            <Card component={component} share={component} />
        )}
    </article>
);
