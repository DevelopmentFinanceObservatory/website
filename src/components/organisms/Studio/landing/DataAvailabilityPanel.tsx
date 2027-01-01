'use client';

import Link from 'next/link';

import styles from './DataAvailabilityPanel.module.scss';

import Icon from '@/components/atoms/Icon/Icon';
import Modal from '@/components/molecules/Modal/Modal';
import { aidLine, type CatalogueCounts, catalogueTiles, scopeLine } from '@/lib/search/catalogue';
import type { PublisherOption } from '@/lib/sources/search';
import { type Half, sourceDatasetCount, sourceHref } from '@/lib/studio/dataAvailability';

type DataAvailabilityPanelProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    counts: Half<CatalogueCounts>;
    sources: Half<PublisherOption[]>;
    onAsk: (() => void) | null;
};

const isPending = (half: Half<unknown>): boolean =>
    half.status === 'unread' || half.status === 'reading';

/**
 * The landing's "What data is available?" drawer. Each half shows its placeholder until it arrives,
 * and a failed half shows as empty.
 *
 * Every link here sets `prefetch={false}` because /data/sources is force-dynamic, and a viewport
 * prefetch renders it in full, one graph read per link.
 */
const DataAvailabilityPanel = ({
    open,
    onOpenChange,
    counts,
    sources,
    onAsk,
}: DataAvailabilityPanelProps) => {
    const read = counts.status === 'read' ? counts.value : null;
    const aid = aidLine(read?.aid ?? null);
    const tiles = catalogueTiles(read && { counts: read }, 'datasets');
    const rows = sources.status === 'read' ? sources.value : [];

    return (
        <Modal
            open={open}
            onOpenChange={onOpenChange}
            title="What data is available?"
            autoFocus
            footer={
                <nav className={styles.actions} aria-label="Next steps">
                    <Link href="/data/sources" prefetch={false} className={styles.action}>
                        Browse Sources
                        <Icon name="arrow" className={styles.actionIcon} />
                    </Link>
                    {onAsk && (
                        <button type="button" className={styles.action} onClick={onAsk}>
                            Ask a follow-up
                            <Icon name="arrow" className={styles.actionIcon} />
                        </button>
                    )}
                </nav>
            }
        >
            {/* One live region covers both halves, and reads the change out once neither is
                pending. */}
            <div
                className={styles.body}
                aria-live="polite"
                aria-busy={isPending(counts) || isPending(sources)}
            >
                {isPending(counts) ? (
                    <p className={styles.text}>Reading the catalogue…</p>
                ) : (
                    <>
                        <p className={styles.text}>{scopeLine(read)}</p>
                        {aid && <p className={styles.text}>{aid}</p>}
                        {tiles.length > 0 && (
                            <dl className={styles.facts}>
                                {tiles.map((tile) => (
                                    <div key={tile.label} className={styles.fact}>
                                        <dt className={styles.factLabel}>{tile.label}</dt>
                                        <dd className={styles.factValue}>{tile.value}</dd>
                                    </div>
                                ))}
                            </dl>
                        )}
                    </>
                )}
                {isPending(sources) ? (
                    <p className={styles.text}>Reading the sources…</p>
                ) : (
                    rows.length > 0 && (
                        <>
                            <p className={styles.text}>Sources:</p>
                            <ul className={styles.sources}>
                                {rows.map((source) => (
                                    <li key={source.label} className={styles.source}>
                                        <Link
                                            href={sourceHref(source)}
                                            prefetch={false}
                                            className={styles.sourceLink}
                                        >
                                            {source.label}
                                        </Link>
                                        <span className={styles.sourceCount}>
                                            {sourceDatasetCount(source.count)}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )
                )}
            </div>
        </Modal>
    );
};

export default DataAvailabilityPanel;
