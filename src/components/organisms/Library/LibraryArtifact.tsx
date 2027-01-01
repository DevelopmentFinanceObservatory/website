import classNames from 'classnames';
import Link from 'next/link';
import { Fragment } from 'react';

import ArtifactEmbed from './ArtifactEmbed';
import ArtifactToc from './ArtifactToc';
import EditArtifact from './EditArtifact';
import styles from './LibraryArtifact.module.scss';
import { downloadName, LibraryChartData } from './LibraryChartData';
import { KIND_ICONS, StatusBadge, TopicTags } from './parts';
import ShareButton from './ShareButton';

import Button from '@/components/atoms/Button/Button';
import Icon from '@/components/atoms/Icon/Icon';
import CodeBox from '@/components/molecules/CodeBox/CodeBox';
import PageFade from '@/components/molecules/PageFade/PageFade';
import PageHero from '@/components/molecules/PageHero/PageHero';
import { ComponentShare } from '@/components/organisms/ComponentShare/ComponentShare';
import type { Component } from '@/lib/components/client';
import {
    artifactPath,
    KIND_LABELS,
    LIBRARY_AUTHOR,
    type LibraryArtifact as Artifact,
    libraryDate,
    type LibraryStep,
    type ReplacementChoice,
    textUpdated,
} from '@/lib/library/artifact';
import type { LibraryChartData as ChartData } from '@/lib/library/chartData';
import { cardCitations, type DrawnCards } from '@/lib/library/citation';
import { parseProse } from '@/lib/library/prose';
import { dataThroughText } from '@/lib/studio/dataThrough';
import { embedPinsOf } from '@/lib/studio/embedHost';
import type { EmbedFallback } from '@/lib/studio/embedSnippet';

const copyLabel = (form: string, cards: string | null) =>
    `Copy the ${form} citation${cards ? ` for ${cards}` : ''}`;

const pad = (index: number) => String(index + 1).padStart(2, '0');

const Prose = ({ text }: { text: string }) => (
    <>
        {parseProse(text).map((block, index) =>
            block.type === 'list' ? (
                <ul key={index} className={styles.bullets}>
                    {block.items.map((item, position) => (
                        <li key={position}>{item}</li>
                    ))}
                </ul>
            ) : (
                <p key={index} className={styles.paragraph}>
                    {block.lines.map((line, position) => (
                        <Fragment key={position}>
                            {position > 0 && <br />}
                            {line}
                        </Fragment>
                    ))}
                </p>
            ),
        )}
    </>
);

const MethodStep = ({ step, index }: { step: LibraryStep; index: number }) => {
    const label = (
        <span className={styles.stepLabel}>
            {step.verb && step.object ? (
                <>
                    <b>{step.verb}</b>
                    <i className={styles.stepDot}>·</i>
                    {step.object}
                </>
            ) : (
                step.object || step.title
            )}
        </span>
    );

    return (
        <li className={styles.step}>
            <span className={styles.stepIndex}>{pad(index)}</span>
            {step.detail ? (
                <details className={styles.stepMore}>
                    <summary className={styles.stepRow}>
                        {label}
                        <Icon name="chevron-down" className={styles.stepChevron} />
                    </summary>
                    <p className={styles.stepDetail}>{step.detail}</p>
                </details>
            ) : (
                <span className={styles.stepRow}>{label}</span>
            )}
        </li>
    );
};

/** One Library artifact's page. `embedText` is the text after the embed frame, which the Embed
 *  panel completes from its route when it is not `complete`. `componentPage` is null when the
 *  component could not be read. The citations give the page's address, `citeAs`, and are retrieved
 *  on `accessed`, the day the page was rendered. `drawn` is the cards the page drew. `replacements`
 *  gives an admin the Edit button, and lists the artifacts its Delete can name as the
 *  replacement. */
const LibraryArtifact = ({
    artifact,
    chartData,
    embedText,
    origin,
    citeAs,
    drawn,
    ended = false,
    accessed,
    replacements,
    componentPage,
}: {
    artifact: Artifact;
    chartData: readonly ChartData[];
    embedText: EmbedFallback;
    origin: string;
    citeAs: string;
    drawn: DrawnCards;
    ended?: boolean;
    accessed: Date;
    replacements?: readonly ReplacementChoice[];
    componentPage?: Component | null;
}) => {
    const dataThrough =
        artifact.mode === 'snapshot'
            ? dataThroughText(artifact.cardDates.map((dates) => dates.dataThrough))
            : null;
    const studioHref =
        artifact.kind === 'data'
            ? `/data?share=${artifact.shareId}`
            : `/s/${componentPage?.shareCode ?? artifact.shareId}`;
    const single = artifact.kind !== 'canvas' && artifact.kind !== 'data' && chartData.length === 1;
    const [first] = chartData;
    const rowDownload =
        single && first?.download && first.csvHref
            ? { data: first.download, href: first.csvHref, name: downloadName(first) }
            : null;
    const citations = cardCitations(artifact, citeAs, accessed, drawn);
    const sections = [
        { id: 'artifact', label: 'Artifact' },
        ...(artifact.content
            ? [{ id: 'findings', label: artifact.contentTitle ?? 'Key Findings' }]
            : []),
        { id: 'sources', label: 'Sources' },
        ...(artifact.steps.length > 0 ? [{ id: 'method', label: 'Method' }] : []),
    ];

    return (
        <section className={styles.section}>
            <PageHero tone="dark" boxMinHeight={220}>
                <Link href="/library" prefetch={false} className={styles.back}>
                    <span className={styles.backIcon} aria-hidden="true">
                        <Icon name="arrow" />
                    </span>
                    Library
                </Link>
                <h1 className={styles.title}>{artifact.title}</h1>
                {artifact.description && <p className={styles.lead}>{artifact.description}</p>}
            </PageHero>

            <div className={styles.body}>
                <ArtifactToc sections={sections} />

                <div id="artifact" className={styles.artifact}>
                    {artifact.kind === 'data' ? (
                        <div className={styles.dataBox}>
                            <Icon name={KIND_ICONS.data} className={styles.dataIcon} />
                            <p>
                                A dataset from the DFO search, with its parts and their downloads.
                            </p>
                            <Button href={studioHref} prefetch={false} variant="dark" icon="arrow">
                                Open the data
                            </Button>
                        </div>
                    ) : componentPage === null ? (
                        <p>This component is unavailable.</p>
                    ) : componentPage ? (
                        <ComponentShare component={componentPage} />
                    ) : (
                        <ArtifactEmbed
                            className={classNames(
                                styles.frame,
                                artifact.kind === 'canvas' && styles.frameCanvas,
                            )}
                            shareId={artifact.shareId}
                            title={artifact.title}
                            canvas={artifact.kind === 'canvas'}
                            pins={embedPinsOf(chartData)}
                            download={rowDownload}
                            embedText={embedText}
                        />
                    )}
                    {chartData.map((data) => (
                        <LibraryChartData key={data.id} data={data} downloadInRow={single} />
                    ))}
                </div>

                <aside className={styles.aside}>
                    <div className={styles.actions}>
                        <ShareButton url={`${origin}${artifactPath(artifact.slug)}`} />
                        <Button
                            href={studioHref}
                            prefetch={false}
                            variant="light"
                            full
                            icon="arrow"
                        >
                            Open in Studio
                        </Button>
                        {replacements && (
                            <EditArtifact artifact={artifact} replacements={replacements} />
                        )}
                    </div>
                    <dl className={styles.facts}>
                        <div className={styles.fact}>
                            <dt>Type</dt>
                            <dd className={styles.type}>
                                <Icon name={KIND_ICONS[artifact.kind]} />
                                {KIND_LABELS[artifact.kind]}
                            </dd>
                        </div>
                        <div className={styles.fact}>
                            <dt className={styles.statusRow}>
                                Status
                                {!ended && <StatusBadge mode={artifact.mode} />}
                            </dt>
                            <dd>
                                {artifact.mode === 'live'
                                    ? ended
                                        ? 'No longer updates'
                                        : 'Live: follows the source'
                                    : `Pinned: shows the data as published on ${libraryDate(artifact.publishedAt)}`}
                            </dd>
                        </div>
                        {dataThrough && (
                            <div className={styles.fact}>
                                <dt>Data through</dt>
                                <dd>{dataThrough}</dd>
                            </div>
                        )}
                        <div className={styles.fact}>
                            <dt>Published</dt>
                            <dd>
                                {libraryDate(artifact.publishedAt)} by {LIBRARY_AUTHOR}
                            </dd>
                        </div>
                        {textUpdated(artifact) && (
                            <div className={styles.fact}>
                                <dt>Text updated</dt>
                                <dd>{libraryDate(artifact.updatedAt)}</dd>
                            </div>
                        )}
                        {artifact.topics.length > 0 && (
                            <div className={styles.fact}>
                                <dt>Topics</dt>
                                <dd>
                                    <TopicTags topics={artifact.topics} />
                                </dd>
                            </div>
                        )}
                    </dl>
                </aside>

                <div className={styles.rest}>
                    {artifact.content && (
                        <section id="findings" className={styles.block}>
                            <h2 className={styles.heading}>
                                {artifact.contentTitle ?? 'Key Findings'}
                            </h2>
                            <Prose text={artifact.content} />
                        </section>
                    )}

                    <section id="sources" className={styles.block}>
                        <h2 className={styles.heading}>Sources</h2>
                        {artifact.sources.length > 0 && (
                            <ul className={styles.sources}>
                                {artifact.sources.map((source) => (
                                    <li key={source.name} className={styles.source}>
                                        <span>{source.name}</span>
                                        {source.url && (
                                            <a
                                                className={styles.explore}
                                                href={source.url}
                                                target="_blank"
                                                rel="noreferrer"
                                            >
                                                Explore Source
                                                <Icon name="arrow" className={styles.exploreIcon} />
                                            </a>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                        {citations.map((cite, index) => (
                            <div key={index} className={styles.citation}>
                                {cite.label && <p className={styles.citationCard}>{cite.label}</p>}
                                <p className={styles.citationLabel}>Short</p>
                                <CodeBox
                                    value={cite.short}
                                    mono={false}
                                    copyLabel={copyLabel('Short', cite.label)}
                                />
                                <p className={styles.citationLabel}>Reference list</p>
                                <CodeBox
                                    value={cite.full}
                                    mono={false}
                                    copyLabel={copyLabel('Reference list', cite.label)}
                                />
                            </div>
                        ))}
                    </section>

                    {artifact.steps.length > 0 && (
                        <section id="method" className={styles.block}>
                            <h2 className={styles.heading}>Method</h2>
                            <ol className={styles.steps}>
                                {artifact.steps.map((step, index) => (
                                    <MethodStep key={index} step={step} index={index} />
                                ))}
                            </ol>
                        </section>
                    )}
                </div>
            </div>

            <PageFade />
        </section>
    );
};

export default LibraryArtifact;
