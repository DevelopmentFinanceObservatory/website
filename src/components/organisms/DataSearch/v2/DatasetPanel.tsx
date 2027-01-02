'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import classNames from 'classnames';
import { use, useId, useState } from 'react';

import styles from '../DataSearch.module.scss';
import { OptionRow } from '../SlotMenu';

import partStyles from './AnswerParts.module.scss';
import { useCsvColumns } from './FileActions';
import { SearchGuestContext } from './PartView';

import Button from '@/components/atoms/Button/Button';
import { useLeaveSignal } from '@/hooks/useLeaveSignal';
import { useCopied } from '@/components/organisms/Studio/hooks/useCopied';
import { downloadFile } from '@/lib/download';
import type { PartDefinite, VersionSummary } from '@/lib/search/v2/types';
import {
    datasetLinkHref,
    DOWNLOAD_FORMATS,
    latestFile,
    versionFailureText,
    type VersionDownloadLink,
} from '@/lib/search/v2/versionOpen';
import { detailFacts, rowCount } from '@/lib/search/v2/view';

const countFormat = new Intl.NumberFormat('en-US');

type Download = { phase: 'idle' } | { phase: 'loading' } | { phase: 'failed'; text: string };

const [CSV, ...OTHER_FORMATS] = DOWNLOAD_FORMATS;

/**
 * A definite part's side panel: how many rows its data holds, its details,
 * the files of its dataset's latest version (route 8, then route 11's 302 to
 * storage), and its permalink (`/data?spec=`), which opens the dataset,
 * edited or not, at its latest version. `onShare` and `onStudio` show the
 * answer's own Share and Studio here, where the part is the whole answer.
 */
export const DatasetPanel = ({
    part,
    version,
    onShare,
    onStudio,
}: {
    part: PartDefinite;
    /** the version the preview read, once it is read */
    version: VersionSummary | null;
    onShare?: () => void;
    onStudio?: () => void;
}) => {
    const dataset = part.dataset.id;
    const guest = use(SearchGuestContext);
    const leaveSignal = useLeaveSignal();
    const detailsId = useId();
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [download, setDownload] = useState<Download>({ phase: 'idle' });
    const { copied, copy } = useCopied();
    const columns = useCsvColumns((signal) => latestFile(dataset, 'csv', { signal }));
    const count = rowCount(part, version);
    const loading = download.phase === 'loading';

    const start = async (format: VersionDownloadLink['format']) => {
        const signal = leaveSignal();

        setDownload({ phase: 'loading' });

        try {
            downloadFile((await latestFile(dataset, format, { signal })).open);
            setDownload({ phase: 'idle' });
        } catch (error) {
            if (signal.aborted) return;

            setDownload({ phase: 'failed', text: versionFailureText(error, guest) });
        }
    };

    return (
        <aside className={partStyles.panel} aria-label="Dataset">
            {count && (
                <p className={partStyles.count} data-long={count.rows >= 1_000_000 || undefined}>
                    {count.upTo && <span className={partStyles.countPrefix}>up to</span>}
                    {countFormat.format(count.rows)}
                </p>
            )}
            <div className={partStyles.countRow}>
                <p className={partStyles.countLabel}>{count && 'Rows in your data'}</p>
                <Button
                    variant="plain"
                    icon="chevron-down"
                    data-open={detailsOpen}
                    aria-expanded={detailsOpen}
                    aria-controls={detailsId}
                    onClick={() => setDetailsOpen((open) => !open)}
                >
                    Details
                </Button>
            </div>
            <div
                id={detailsId}
                className={classNames(
                    partStyles.accordion,
                    detailsOpen && partStyles.accordionOpen,
                )}
                inert={!detailsOpen}
            >
                <div className={partStyles.accordionInner}>
                    <dl className={partStyles.details}>
                        {detailFacts(part, version).map(({ label, value }) => (
                            <div key={label} className={partStyles.detailRow}>
                                <dt>{label}</dt>
                                <dd>{value}</dd>
                            </div>
                        ))}
                    </dl>
                </div>
            </div>

            <div className={partStyles.actions}>
                <div className={styles.downloadRow}>
                    <Button full disabled={loading} onClick={() => void start(CSV.format)}>
                        {loading ? 'Preparing the file…' : `Download ${CSV.label}`}
                    </Button>
                    <DropdownMenu.Root modal={false}>
                        <DropdownMenu.Trigger asChild>
                            <Button
                                icon="chevron-down"
                                aria-label="Other formats"
                                disabled={loading}
                            />
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Portal>
                            <DropdownMenu.Content
                                className={styles.slotMenu}
                                align="end"
                                sideOffset={4}
                                collisionPadding={16}
                                loop
                            >
                                <div className={styles.slotMenuScroll}>
                                    {OTHER_FORMATS.map(({ format, label }) => (
                                        <DropdownMenu.Item
                                            key={format}
                                            asChild
                                            onSelect={() => void start(format)}
                                        >
                                            <OptionRow>{label}</OptionRow>
                                        </DropdownMenu.Item>
                                    ))}
                                    <DropdownMenu.Item asChild onSelect={columns.toggle}>
                                        <OptionRow>
                                            {columns.open
                                                ? 'Close the CSV columns'
                                                : 'Choose CSV columns'}
                                        </OptionRow>
                                    </DropdownMenu.Item>
                                </div>
                            </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                </div>
                {download.phase === 'failed' && (
                    <p className={partStyles.status} role="alert">
                        {download.text}
                    </p>
                )}
                {columns.panel}
                <div className={partStyles.buttons}>
                    {onShare && (
                        <Button full variant="outline" onClick={onShare}>
                            Share
                        </Button>
                    )}
                    {onStudio && (
                        <Button full variant="outline" onClick={onStudio}>
                            Studio
                        </Button>
                    )}
                </div>
                <div className={partStyles.buttons}>
                    <Button
                        full
                        variant="outline"
                        onClick={() =>
                            void copy(
                                new URL(datasetLinkHref([dataset]), window.location.origin).href,
                            )
                        }
                    >
                        {copied ? 'Link Copied' : 'Copy Link'}
                    </Button>
                </div>
            </div>
        </aside>
    );
};
