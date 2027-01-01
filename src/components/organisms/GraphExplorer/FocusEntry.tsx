'use client';

import classNames from 'classnames';

import { useModel } from './ExploreContext';
import { TermLink } from './ExploreLink';
import styles from './FocusEntry.module.scss';
import { count, ofMembers } from '@/lib/graphExplorer/counts';

import type { LensEntry, ValuesUsed } from '@/lib/graphExplorer/model';

export const useLens = (
    datasetId: string | null,
    ids: readonly string[],
): ReadonlyMap<string, LensEntry> | null => {
    const model = useModel();
    if (datasetId === null) return null;
    return new Map(model.lens(datasetId, ids).map((entry) => [entry.id, entry]));
};

type FocusEntryProps = {
    id: string;
    lens: LensEntry | null;
    datasetLabel: string | null;
    values?: ValuesUsed | null;
};

const FocusEntry = ({ id, lens, datasetLabel, values }: FocusEntryProps) => {
    const unused = lens !== null && !lens.used;

    return (
        <li className={classNames(styles.entry, unused && styles.dim)}>
            <TermLink id={id} />
            {values && <span className={styles.figure}>uses {ofMembers(values)}</span>}
            {lens?.used && (
                <span className={styles.mark}>
                    {lens.members ? (
                        `uses ${ofMembers(lens.members)}`
                    ) : (
                        <>
                            {count(lens.count)}
                            <span className={styles.hidden}> StatVars in {datasetLabel}</span>
                        </>
                    )}
                </span>
            )}
            {unused && <span className={styles.hidden}>, not used by {datasetLabel}</span>}
        </li>
    );
};

export default FocusEntry;
