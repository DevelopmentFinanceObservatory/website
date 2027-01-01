'use client';

import { use, useEffect, useEffectEvent, useState } from 'react';

import styles from '../DataSearch.module.scss';

import { FileActions } from './FileActions';
import { PreviewGrid, SearchGuestContext } from './PartView';

import Button from '@/components/atoms/Button/Button';
import { useLeaveSignal } from '@/hooks/useLeaveSignal';
import { downloadFile } from '@/lib/download';
import {
    datasetLinkHref,
    DOWNLOAD_FORMATS,
    latestFile,
    openVersions,
    openedShareOf,
    seriesRows,
    shareTargets,
    versionCautions,
    versionDownloads,
    versionFailureText,
    versionHeading,
    type OpenedShare,
    type OpenedVersion,
    type UnopenedVersion,
    type VersionDownloadLink,
    type VersionTarget,
} from '@/lib/search/v2/versionOpen';
import { withdrawnLinkText } from '@/lib/search/withdrawn';

/**
 * A definite part's version actions on the v2 answer: a download of each
 * file of its dataset's latest version (route 8, then route 11's 302 to
 * storage), and a copy of its permalink (`/data?spec=`), which opens the
 * dataset, edited or not, at its latest version.
 */
export const PartVersionActions = ({ dataset }: { dataset: string }) => {
    const [state, setState] = useState<
        { phase: 'idle' } | { phase: 'loading' } | { phase: 'failed'; text: string }
    >({ phase: 'idle' });
    const guest = use(SearchGuestContext);
    const [copied, setCopied] = useState(false);
    const leaveSignal = useLeaveSignal();

    const download = async (format: VersionDownloadLink['format']) => {
        const signal = leaveSignal();

        setState({ phase: 'loading' });

        try {
            downloadFile((await latestFile(dataset, format, { signal })).open);
            setState({ phase: 'idle' });
        } catch (error) {
            if (signal.aborted) return;

            setState({ phase: 'failed', text: versionFailureText(error, guest) });
        }
    };

    const copyLink = async () => {
        await navigator.clipboard.writeText(
            new URL(datasetLinkHref([dataset]), window.location.origin).href,
        );
        setCopied(true);
    };

    return (
        <FileActions
            csv={(signal) => latestFile(dataset, 'csv', { signal })}
            downloads={DOWNLOAD_FORMATS.map(({ format, label }) => (
                <Button
                    key={format}
                    variant="outline"
                    small
                    disabled={state.phase === 'loading'}
                    onClick={() => void download(format)}
                >
                    {`Download ${label}`}
                </Button>
            ))}
        >
            <Button variant="outline" small onClick={() => void copyLink()}>
                {copied ? 'Link Copied' : 'Copy Link'}
            </Button>
            {state.phase === 'loading' && (
                <p className={styles.stepsLine} aria-live="polite">
                    Preparing the file…
                </p>
            )}
            {state.phase === 'failed' && <p className={styles.errorLine}>{state.text}</p>}
        </FileActions>
    );
};

const SavedFile = ({ href }: { href: string }) => (
    <Button variant="outline" small href={href} prefetch={false} download>
        Download saved file
    </Button>
);

const VersionFacts = ({ opened }: { opened: OpenedVersion }) => {
    const { facts } = opened;
    const { title, description } = versionHeading(facts);
    const series = seriesRows(facts);
    const cautions = versionCautions(facts);
    const savedFile = opened.target.savedFileHref;
    const downloads = savedFile ? [] : versionDownloads(facts);
    const csv = downloads.find(({ format, pending }) => format === 'csv' && !pending);

    return (
        <div className={styles.results}>
            {opened.target.question && <p className={styles.eyebrow}>{opened.target.question}</p>}
            {title && <p className={styles.resultsTitle}>{title}</p>}
            {description && <p className={styles.stepsLine}>{description}</p>}
            {opened.target.liveFallback && (
                <p className={styles.stepsLine}>
                    This older snapshot did not store a version. These figures are live data.
                </p>
            )}
            {opened.instead && (
                <p className={styles.stepsLine}>
                    {opened.instead === 'latest'
                        ? 'The version this link names is no longer kept. This is the latest data.'
                        : 'This version was replaced. These are the figures of the version that replaced it.'}
                </p>
            )}
            {cautions.length > 0 && (
                <ul aria-label="Warnings">
                    {cautions.map((text) => (
                        <li key={text} className={styles.stepsLine}>
                            {text}
                        </li>
                    ))}
                </ul>
            )}
            {series.length > 0 && (
                <div className={styles.seriesTable} role="region" aria-label="Series" tabIndex={0}>
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">Series</th>
                                <th scope="col">Unit</th>
                                <th scope="col">Span</th>
                                <th scope="col">Latest</th>
                            </tr>
                        </thead>
                        <tbody>
                            {series.map((row, index) => (
                                <tr key={`${row.label}-${index}`}>
                                    <td>{row.label}</td>
                                    <td>{row.unit ?? '—'}</td>
                                    <td>{row.points}</td>
                                    <td>{row.latest}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            <PreviewGrid
                rows={{
                    items: facts.preview ?? [],
                    amounts_unit: facts.amounts_unit,
                    total: { ...facts.coverage, dimensions: facts.dimensions },
                }}
            />
            <FileActions
                csv={
                    csv &&
                    (async () => ({ dataset: opened.dataset, version: facts.id, open: csv.href }))
                }
                downloads={downloads.map((link) => (
                    <Button
                        key={link.format}
                        variant="outline"
                        small
                        href={link.href}
                        prefetch={false}
                        download
                        aria-disabled={link.pending || undefined}
                    >
                        {`Download ${link.label}`}
                    </Button>
                ))}
            >
                {savedFile && <SavedFile href={savedFile} />}
            </FileActions>
        </div>
    );
};

type Opened =
    | { phase: 'loading' }
    | { phase: 'failed'; text: string }
    | {
          phase: 'ready';
          withdrawnParts: number[];
          title: string | null;
          versions: (OpenedVersion | UnopenedVersion)[];
      };

const readShare = async (id: string, signal: AbortSignal): Promise<OpenedShare | null> => {
    const res = await fetch(`/api/share/${encodeURIComponent(id)}`, { signal });

    return res.ok ? openedShareOf(await res.json(), id) : null;
};

/**
 * A share or dataset link opened on the `/v2` version path
 * (src/lib/search/v2/versionOpen): each part's version facts, its series,
 * its first rows and its files, or a line for one that did not open. The
 * parent keys it by the link, so another link mounts a fresh view.
 */
export const OpenedLinkView = ({
    link,
}: {
    link: { kind: 'share'; id: string } | { kind: 'datasets'; targets: VersionTarget[] };
}) => {
    const guest = use(SearchGuestContext);
    const [opened, setOpened] = useState<Opened>({ phase: 'loading' });
    const key = link.kind === 'share' ? `share:${link.id}` : JSON.stringify(link.targets);

    // Reads the link's parts; the effect sets `opened` once the read ends,
    // unless its signal aborted first.
    const open = useEffectEvent(async (signal: AbortSignal): Promise<Opened> => {
        try {
            const share = link.kind === 'share' ? await readShare(link.id, signal) : null;

            if (link.kind === 'share' && !share) {
                return { phase: 'failed', text: 'There is no such share.' };
            }

            const targets = share
                ? shareTargets(share)
                : link.kind === 'datasets'
                  ? link.targets
                  : [];
            const versions = await openVersions(targets, { signal, guest });

            return {
                phase: 'ready',
                title: share?.query ?? null,
                versions,
                withdrawnParts: share?.withdrawnParts ?? [],
            };
        } catch (error) {
            return { phase: 'failed', text: versionFailureText(error, guest) };
        }
    });

    useEffect(() => {
        const controller = new AbortController();

        void open(controller.signal).then((result) => {
            if (!controller.signal.aborted) {
                setOpened(result);
            }
        });

        return () => controller.abort();
    }, [key]);

    if (opened.phase === 'loading') {
        return (
            <p className={styles.stepsLine} aria-live="polite">
                Opening the data…
            </p>
        );
    }

    if (opened.phase === 'failed') {
        return <p className={styles.errorLine}>{opened.text}</p>;
    }

    return (
        <>
            {opened.title && <h1 className={styles.query}>{opened.title}</h1>}
            {opened.withdrawnParts.map((index) => (
                <p key={index} className={styles.resultsEmpty}>
                    The data for part {index + 1} was withdrawn.
                </p>
            ))}
            {opened.versions.map((version) =>
                version.facts ? (
                    <VersionFacts key={version.target.partIndex} opened={version} />
                ) : (
                    <div key={version.target.partIndex} className={styles.results}>
                        {(version.target.question || opened.versions.length > 1) && (
                            <p className={styles.eyebrow}>
                                {version.target.question ?? version.target.dataset}
                            </p>
                        )}
                        <p
                            className={
                                version.failure === null ? styles.resultsEmpty : styles.errorLine
                            }
                        >
                            {version.failure ?? withdrawnLinkText(version.target.version)}
                        </p>
                        {version.savedFileHref && (
                            <div className={styles.actions}>
                                <SavedFile href={version.savedFileHref} />
                            </div>
                        )}
                    </div>
                ),
            )}
        </>
    );
};
