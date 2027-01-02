'use client';

import { use, useId, useState, type ReactNode } from 'react';

import styles from '../DataSearch.module.scss';

import { SearchGuestContext } from './PartView';

import Button from '@/components/atoms/Button/Button';
import { useLeaveSignal } from '@/hooks/useLeaveSignal';
import { readRows } from '@/lib/search/v2/datasets';
import { csvColumnsHref, versionFailureText } from '@/lib/search/v2/versionOpen';
import { columnLabel, optionalColumns } from '@/lib/search/v2/view';

/** A version's CSV: the version, and the address that downloads the file. */
type CsvFile = { dataset: string; version: string; open: string };

type Columns =
    | { phase: 'loading' }
    | { phase: 'failed'; text: string }
    | { phase: 'ready'; href: string; optional: string[] };

const ColumnChoice = ({ href, optional }: { href: string; optional: readonly string[] }) => {
    const [dropped, setDropped] = useState<readonly string[]>([]);
    const kept = optional.filter((name) => !dropped.includes(name));

    return (
        <>
            <fieldset>
                <legend>Columns to keep in the CSV</legend>
                <p>
                    The other columns are always in the file, among them value, unit, period,
                    source, places, and parties. One such download runs at a time.
                </p>
                <ul>
                    {optional.map((name) => (
                        <li key={name}>
                            <label>
                                <input
                                    type="checkbox"
                                    checked={kept.includes(name)}
                                    onChange={({ target }) =>
                                        setDropped((names) =>
                                            target.checked
                                                ? names.filter((other) => other !== name)
                                                : [...names, name],
                                        )
                                    }
                                />
                                <span>
                                    {columnLabel(name)} <code>{name}</code>
                                </span>
                            </label>
                        </li>
                    ))}
                </ul>
            </fieldset>
            <Button
                variant="outline"
                small
                href={csvColumnsHref(href, optional, kept)}
                prefetch={false}
                download
            >
                Download CSV with these columns
            </Button>
        </>
    );
};

/**
 * The choice of the columns to keep in the CSV that `csv` finds: `toggle` opens
 * and closes `panel`. The version's first row names the file's columns, and is
 * read when the choice opens, and again on the next opening if that failed.
 */
export const useCsvColumns = (csv: ((signal: AbortSignal) => Promise<CsvFile>) | undefined) => {
    const guest = use(SearchGuestContext);
    const leaveSignal = useLeaveSignal();
    const panelId = useId();
    const [open, setOpen] = useState(false);
    const [columns, setColumns] = useState<Columns | null>(null);

    const read = async (find: NonNullable<typeof csv>) => {
        const signal = leaveSignal();

        setColumns({ phase: 'loading' });

        try {
            const file = await find(signal);
            const { items } = await readRows(file.dataset, file.version, {
                signal,
                pageSize: 1,
                order: 'file',
            });
            const optional = optionalColumns(Object.keys(items[0] ?? {}));

            signal.throwIfAborted();
            setColumns({ phase: 'ready', href: file.open, optional });
        } catch (error) {
            if (signal.aborted) return;

            setColumns({ phase: 'failed', text: versionFailureText(error, guest) });
        }
    };

    const toggle = () => {
        setOpen(!open);

        if (csv && !open && (!columns || columns.phase === 'failed')) void read(csv);
    };

    const panel = csv && (
        <div id={panelId} className={styles.csvColumns} hidden={!open}>
            {columns?.phase === 'loading' && <p role="status">Reading the columns…</p>}
            {columns?.phase === 'failed' && (
                <p className={styles.errorLine} role="alert">
                    {columns.text}
                </p>
            )}
            {columns?.phase === 'ready' &&
                (columns.optional.length > 0 ? (
                    <ColumnChoice href={columns.href} optional={columns.optional} />
                ) : (
                    <p>This file has no columns to leave out.</p>
                ))}
        </div>
    );

    return { open, toggle, panelId, panel };
};

/**
 * A version's row of `downloads`, the CSV's first, then `children`. With
 * `csv`, which finds the CSV, a button after the CSV's opens the choice of its
 * columns (useCsvColumns).
 */
export const FileActions = ({
    csv,
    downloads: [first, ...others],
    children,
}: {
    csv: ((signal: AbortSignal) => Promise<CsvFile>) | undefined;
    downloads: readonly ReactNode[];
    children?: ReactNode;
}) => {
    const columns = useCsvColumns(csv);

    return (
        <>
            <div className={styles.actions}>
                {first}
                {csv && (
                    <Button
                        variant="outline"
                        small
                        aria-expanded={columns.open}
                        aria-controls={columns.panelId}
                        onClick={columns.toggle}
                    >
                        Choose CSV columns
                    </Button>
                )}
                {others}
                {children}
            </div>
            {columns.panel}
        </>
    );
};
