'use client';

import classNames from 'classnames';

import styles from './DataSearch.module.scss';
import SearchTable from './SearchTable';

import Button from '@/components/atoms/Button/Button';
import { localShortDateText } from '@/lib/sources/updateDates';
import type { SpecObservations } from '@/lib/search/types';
import {
    retentionText,
    type StoredVersion,
    statVarHeading,
    statVarParts,
} from '@/lib/search/versionLink';
import { THIS_VERSION_WITHDRAWN } from '@/lib/search/withdrawn';

/**
 * A version link to a version Search cannot replay (a pinned-StatVar
 * definition), shown from the version's stored rows alone. `observations` is
 * undefined while the rows load, 'withdrawn' when the version's data was
 * withdrawn, and null when they could not be read.
 */
const VersionSnapshot = ({
    version,
    observations,
    onStartNew,
    onRetry,
}: {
    version: StoredVersion;
    observations: SpecObservations | 'withdrawn' | null | undefined;
    onStartNew: () => void;
    onRetry: () => void;
}) => {
    const withdrawn = observations === 'withdrawn';
    const parts =
        observations && observations !== 'withdrawn'
            ? statVarParts(version.link.specId, observations)
            : [];
    // The rows name their StatVars; the sources stand in until they arrive.
    const title =
        parts.length > 0
            ? statVarHeading(parts.map((part) => part.variableText))
            : version.sources.join(', ') || 'Dataset';
    const retention = version.retention && retentionText(version.retention, new Date());

    return (
        <div className={styles.result}>
            <div className={styles.resultToolbar}>
                <p className={styles.shareNote}>
                    Snapshot
                    {version.createdAt &&
                        ` · data as of ${localShortDateText(new Date(version.createdAt))}`}
                    {retention && ` · ${retention}`}
                </p>
            </div>
            <div className={classNames(styles.hero, styles.heroBare)}>
                <div className={styles.heroMain}>
                    <p className={styles.eyebrow}>Your Dataset</p>
                    <h1 className={styles.query}>{title}</h1>
                    {/* Until the rows name the StatVars, the heading is the sources. */}
                    {parts.length > 0 && version.sources.length > 0 && (
                        <p className={styles.byline}>{version.sources.join(', ')}</p>
                    )}
                    <div className={styles.actions}>
                        {version.download && !withdrawn && (
                            <Button
                                variant="outline"
                                href={version.download.href}
                                prefetch={false}
                                download
                            >
                                {`Download ${version.download.format.toUpperCase()}`}
                            </Button>
                        )}
                        <Button variant="outline" onClick={onStartNew}>
                            Start New
                        </Button>
                    </div>
                </div>
            </div>
            {withdrawn ? (
                <div className={styles.results}>
                    <p className={styles.resultsEmpty}>{THIS_VERSION_WITHDRAWN}</p>
                </div>
            ) : observations === null ? (
                <div className={styles.results}>
                    <p className={styles.resultsTitle}>Results Preview</p>
                    <p className={styles.resultsEmpty}>
                        The rows of this version could not be loaded.
                        {version.download && ' The download holds the full data.'}
                    </p>
                    <div className={styles.actions}>
                        <Button variant="outline" onClick={onRetry}>
                            Try again
                        </Button>
                    </div>
                </div>
            ) : observations && parts.length === 0 ? (
                <div className={styles.results}>
                    <p className={styles.resultsTitle}>Results Preview</p>
                    <p className={styles.resultsEmpty}>This version holds no observations.</p>
                </div>
            ) : (
                <SearchTable parts={parts} observationsPending={observations === undefined} />
            )}
        </div>
    );
};

export default VersionSnapshot;
