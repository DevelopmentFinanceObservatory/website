'use client';

import classNames from 'classnames';
import { useRouter } from 'next/navigation';
import { useEffect, useEffectEvent, useState } from 'react';

import Button from '@/components/atoms/Button/Button';
import { decodePermalinkState } from '@/lib/search/permalink';
import { snapshotLiveNote } from '@/lib/search/resultNotes';
import {
    fetchSearchShare,
    fetchSnapshotObservations,
    fetchVersionLink,
    type OpenedSearchShare,
} from '@/lib/search/searchClient';
import { planCoverageText, planSentenceText, segmentText } from '@/lib/search/sentencePlan';
import { shareDownloadLinks } from '@/lib/search/shareDownload';
import { hasDefiniteSpec, type SpecObservations } from '@/lib/search/types';
import {
    parseVersionLink,
    retentionText,
    type StoredVersion,
    type VersionRetention,
    versionDownloadHref,
    versionLinkHref,
} from '@/lib/search/versionLink';
import { unresolvedPartText } from '@/lib/search/view';
import { isWithdrawn, previewPart, withdrawnLinkText } from '@/lib/search/withdrawn';
import { localShortDateText } from '@/lib/sources/updateDates';

import styles from './DataSearch.module.scss';
import { SearchDecline } from './SearchAnswer';
import SearchPanel from './SearchPanel';
import SearchTable from './SearchTable';
import { useSearchRun } from './useSearchRun';
import VersionSnapshot from './VersionSnapshot';

type StoredView = { version: StoredVersion; rows?: SpecObservations | 'withdrawn' | null };

const LegacySearchLink = ({ link }: { link: string }) => {
    const search = useSearchRun();
    const router = useRouter();
    const [attempt, setAttempt] = useState(0);
    const [opened, setOpened] = useState<OpenedSearchShare | null>(null);
    const [retention, setRetention] = useState<VersionRetention | null>(null);
    const [stored, setStored] = useState<StoredView | null>(null);
    const [failure, setFailure] = useState<string | null>(null);

    const latest = parseVersionLink(new URLSearchParams(link));

    const run = useEffectEvent(async (signal: AbortSignal) => {
        const params = new URLSearchParams(link);
        const share = params.get('share');

        if (share) {
            const found = await fetchSearchShare(share, signal);

            if (signal.aborted) return;
            if (!found) {
                setFailure('This share is unavailable.');
                return;
            }

            setOpened(found);
            if (!found.refs.length) {
                setFailure(
                    found.withdrawnParts?.length
                        ? 'The data in this share was withdrawn.'
                        : 'This share is unavailable.',
                );
                return;
            }
            search.openShare(found, 'share');
            return;
        }

        const dataset = parseVersionLink(params);

        if (dataset) {
            const result = await fetchVersionLink(dataset, signal);

            if (signal.aborted) return;
            if (result.kind === 'opened') {
                setOpened(result.shared);
                setRetention(result.retention);
                search.openShare(result.shared, 'version_link');
            } else if (result.kind === 'stored') {
                const { version } = result;

                setStored({ version });
                const rows = await fetchSnapshotObservations(
                    version.link.specId,
                    version.link.contentVersion,
                    signal,
                );

                if (!signal.aborted) setStored({ version, rows });
            } else {
                setFailure(
                    result.kind === 'withdrawn'
                        ? withdrawnLinkText(dataset.contentVersion)
                        : 'This dataset could not be opened.',
                );
            }
            return;
        }

        const encoded = params.get('s');
        const query = params.get('q');
        const saved = encoded && query ? await decodePermalinkState(encoded) : null;

        if (signal.aborted) return;
        if (saved) {
            search.replay(saved, 'permalink');
        } else if (query && encoded) {
            search.run({ kind: 'raw_text', query }, query, 'permalink');
        } else {
            setFailure('This data link is unavailable.');
        }
    });

    useEffect(() => {
        const controller = new AbortController();

        queueMicrotask(() => {
            if (controller.signal.aborted) return;
            void run(controller.signal).catch(() => {
                if (!controller.signal.aborted) setFailure('This data link could not be opened.');
            });
        });
        return () => controller.abort();
    }, [link, attempt]);

    const retry = () => {
        search.reset();
        setFailure(null);
        setStored(null);
        setOpened(null);
        setRetention(null);
        setAttempt((next) => next + 1);
    };

    const seen = new Set<string>();
    const parts = search.parts.filter(hasDefiniteSpec).filter(({ hydratedSpec }) => {
        const { spec_id: id } = hydratedSpec;
        if (seen.has(id)) return false;

        seen.add(id);
        return true;
    });
    const ready = parts.map(previewPart);
    const served = ready.filter((part) => !isWithdrawn(part));
    const liveNote = snapshotLiveNote(
        served.map(({ spec, variableText }) => ({
            specId: spec.spec_id,
            name: variableText ?? spec.shape?.label ?? 'Dataset',
        })),
        search.unreadableSnapshots,
    );
    const linkRetention = retention && retentionText(retention, new Date());
    const plan = search.response?.sentence_plan;
    const heading = planSentenceText(plan) || search.query || opened?.query || 'Dataset';
    const coverage = planCoverageText(plan);
    const byline = segmentText(plan, 'byline');
    const assumptions = segmentText(plan, 'assumption');
    const message = failure ?? (search.phase === 'error' ? search.error : null);
    const loading = search.phase === 'loading' || (search.phase === 'idle' && !failure);
    const decline = search.answer?.kind === 'declined' ? search.answer : null;
    const downloads = opened?.link?.contentVersion
        ? [{ path: versionDownloadHref(opened.link), ref: null }]
        : opened && !opened.link
          ? shareDownloadLinks(opened.id, opened.refs, opened.mode).filter(
                ({ ref }) => opened.mode === 'live' || (ref ?? opened.refs[0])?.contentVersion,
            )
          : [];
    const panel =
        downloads.length === 0 && served.length === 1 && parts.length === 1 ? parts[0] : undefined;

    return (
        <section className={styles.section} data-nav-dark="true">
            {stored ? (
                <VersionSnapshot
                    version={stored.version}
                    observations={stored.rows}
                    onStartNew={() => router.push('/data')}
                    onRetry={retry}
                />
            ) : (
                <div className={styles.result}>
                    {opened?.mode === 'snapshot' && served.length > 0 && (
                        <p className={styles.shareNote} role="status">
                            {!liveNote?.allLive && (
                                <>
                                    Snapshot · data as of{' '}
                                    {localShortDateText(new Date(opened.createdAt))}
                                    {linkRetention && ` · ${linkRetention}`}
                                    {liveNote && ' · '}
                                </>
                            )}
                            {liveNote?.text}
                        </p>
                    )}
                    <div className={classNames(styles.hero, !panel && styles.heroBare)}>
                        <div className={styles.heroMain}>
                            <p className={styles.eyebrow}>
                                {decline ? 'Your Query' : 'Your Dataset'}
                            </p>
                            <h1 className={styles.query}>{heading}</h1>
                            {opened?.refs.length
                                ? opened.withdrawnParts?.map((index) => (
                                      <p key={index} className={styles.shareNote}>
                                          The data for part {index + 1} was withdrawn.
                                      </p>
                                  ))
                                : null}
                            {decline && <SearchDecline reason={decline.reason} />}
                            {coverage && <p className={styles.byline}>{coverage}</p>}
                            {byline && <p className={styles.byline}>{byline}</p>}
                            {assumptions && <p className={styles.byline}>{assumptions}</p>}
                            {message && (
                                <p className={styles.errorLine} role="alert">
                                    {message}
                                </p>
                            )}
                            {loading && (
                                <p className={styles.stepsLine} role="status">
                                    Loading data…
                                </p>
                            )}
                            <div className={styles.actions}>
                                <Button variant="outline" href="/data" prefetch={false}>
                                    Start New
                                </Button>
                                {message && (
                                    <Button variant="outline" onClick={retry}>
                                        Retry
                                    </Button>
                                )}
                                {latest?.contentVersion && (
                                    <Button
                                        variant="outline"
                                        href={versionLinkHref({ ...latest, contentVersion: null })}
                                        prefetch={false}
                                    >
                                        View latest
                                    </Button>
                                )}
                                {opened?.mode === 'snapshot' &&
                                    !opened.link &&
                                    served.length > 0 && (
                                        <Button
                                            variant="outline"
                                            onClick={() => {
                                                setOpened(null);
                                                search.openShare(
                                                    { ...opened, mode: 'live' },
                                                    'share',
                                                );
                                            }}
                                        >
                                            View latest
                                        </Button>
                                    )}
                                {served.length > 0 &&
                                    downloads.map(({ path, ref }) => (
                                        <Button
                                            key={path}
                                            variant="outline"
                                            href={path}
                                            prefetch={false}
                                            download
                                        >
                                            {ref?.variableText
                                                ? `Download ${ref.variableText}`
                                                : 'Download data'}
                                        </Button>
                                    ))}
                            </div>
                        </div>
                        {panel && <SearchPanel spec={panel.hydratedSpec} versions />}
                    </div>
                    {search.parts.map(({ index, part, editError }) => {
                        const note = editError ?? unresolvedPartText(part);

                        return (
                            note && (
                                <p key={index} className={styles.resultsEmpty}>
                                    {note}
                                </p>
                            )
                        );
                    })}
                    {ready.length > 0 && (
                        <SearchTable
                            parts={ready}
                            observationsPending={parts.some(
                                ({ observationsPending }) => observationsPending,
                            )}
                        />
                    )}
                </div>
            )}
        </section>
    );
};

export default LegacySearchLink;
