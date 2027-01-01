'use client';

import styles from './DownloadOptions.module.scss';
import type { DownloadSheetState } from './DatasetDownload';

import Button from '@/components/atoms/Button/Button';
import Icon from '@/components/atoms/Icon/Icon';
import Modal from '@/components/molecules/Modal/Modal';
import SegmentedTabs from '@/components/molecules/SegmentedTabs/SegmentedTabs';
import { DATASET_FORMATS, type DatasetFormat } from '@/lib/search/searchClient';

// What the bundle switch adds beside the data file.
const BUNDLE_FILES =
    'README.md, SOURCES.md, CITATION.cff and datapackage.json, zipped with the data';
// Why the switch is off for a format the version's bundle does not hold.
const BUNDLE_CSV_ONLY = 'Comes with CSV only. This format downloads on its own.';

/** A checkbox row: a visible box, a name, and a quiet detail line under it. */
const CheckRow = ({
    checked,
    name,
    detail,
    onToggle,
    disabled = false,
}: {
    checked: boolean;
    name: string;
    detail: string;
    onToggle: () => void;
    disabled?: boolean;
}) => (
    <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        className={styles.check}
        // aria-disabled keeps the row in the tab order, so its detail line
        // saying why it is off is still read out.
        aria-disabled={disabled || undefined}
        onClick={disabled ? undefined : onToggle}
    >
        <span className={styles.box} aria-hidden="true">
            <Icon name="check" />
        </span>
        <span className={styles.checkText}>
            <span className={styles.checkName}>{name}</span>
            <span className={styles.checkDetail}>{detail}</span>
        </span>
    </button>
);

/**
 * The "Download options" dialog behind the Download button's chevron: the
 * format, and one switch for the README, sources and citation files. The body
 * scrolls under a pinned Download button. The card keeps the choices, so the
 * Download button beside the chevron repeats them in one click.
 */
const DownloadOptions = ({
    state,
    downloadLabel,
}: {
    state: DownloadSheetState;
    downloadLabel: string;
}) => (
    <Modal
        open={state.optionsOpen}
        onOpenChange={state.openOptions}
        title="Download options"
        placement="center"
        autoFocus
        footer={
            <Button
                variant="dark"
                full
                disabled={state.downloading}
                onClick={() => {
                    state.openOptions(false);
                    void state.download();
                }}
            >
                {downloadLabel}
            </Button>
        }
    >
        <div className={styles.options}>
            <section className={styles.section}>
                <h3 className={styles.sectionTitle}>Format</h3>
                <div className={styles.tabs}>
                    <SegmentedTabs
                        tabs={DATASET_FORMATS}
                        value={state.format}
                        onChange={(id) => state.setFormat(id as DatasetFormat)}
                    />
                </div>
            </section>
            <section className={styles.section}>
                <h3 className={styles.sectionTitle}>Include</h3>
                <CheckRow
                    checked={state.bundle && state.bundleOffered}
                    name="README, sources and citation"
                    detail={state.bundleOffered ? BUNDLE_FILES : BUNDLE_CSV_ONLY}
                    onToggle={state.toggleBundle}
                    disabled={!state.bundleOffered}
                />
            </section>
        </div>
    </Modal>
);

export default DownloadOptions;
