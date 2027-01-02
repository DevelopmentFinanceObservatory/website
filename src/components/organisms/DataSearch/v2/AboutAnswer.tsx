'use client';

import searchStyles from '../DataSearch.module.scss';

import styles from './AnswerParts.module.scss';

import Icon from '@/components/atoms/Icon/Icon';
import SourceLink from '@/components/atoms/SourceLink/SourceLink';
import { useCopied } from '@/components/organisms/Studio/hooks/useCopied';
import type { Part, VersionSummary } from '@/lib/search/v2/types';
import { aboutAnswer, editKindOf, type AboutSource, type ViewAction } from '@/lib/search/v2/view';
import type { EditKind } from '@/lib/search/searchEvents';

/** A citation's text with the control that copies it. */
export const CiteAs = ({ text }: { text: string }) => {
    const { copied, copy } = useCopied();
    const label = copied ? 'Copied' : 'Copy citation';

    return (
        <div className={styles.group}>
            <p className={styles.groupTitle}>Cite as</p>
            <p className={styles.cite}>
                <span>{text}</span>
                <button
                    type="button"
                    className={styles.copy}
                    aria-label={label}
                    title={label}
                    onClick={() => void copy(text)}
                >
                    <Icon name={copied ? 'check' : 'copy'} />
                </button>
            </p>
        </div>
    );
};

const Source = ({ source }: { source: AboutSource }) => {
    const { licence, publisher } = source;

    return (
        <div className={styles.source}>
            <p className={styles.sourceName}>
                {source.node ? (
                    <SourceLink dcid={source.node} className={styles.sourceLink}>
                        {source.name}
                        <Icon name="arrow-small" />
                    </SourceLink>
                ) : (
                    source.name
                )}
            </p>
            {(publisher || licence) && (
                <p className={styles.meta}>
                    {publisher}
                    {publisher && licence && ' · '}
                    {licence?.url ? (
                        <a href={licence.url} target="_blank" rel="noreferrer">
                            {licence.label}
                        </a>
                    ) : (
                        licence?.label
                    )}
                </p>
            )}
        </div>
    );
};

const Lines = ({ title, lines }: { title: string; lines: string[] }) =>
    lines.length > 0 && (
        <div className={styles.group}>
            <p className={styles.groupTitle}>{title}</p>
            {lines.map((line) => (
                <p key={line} className={styles.line}>
                    {line}
                </p>
            ))}
        </div>
    );

/** The "About this answer" panel of a definite part (aboutAnswer). */
export const AboutAnswer = ({
    part,
    version,
    onAct,
}: {
    part: Part;
    version: VersionSummary | null;
    onAct: (action: ViewAction, editKind: EditKind) => void;
}) => {
    const { facts, assumed, notes, inside, open, sources, cite } = aboutAnswer(part, version);

    return (
        <section className={styles.about} aria-label="About this answer">
            <dl className={styles.facts}>
                {facts.map(({ key, label, value, note }) => (
                    <div key={key} className={styles.fact}>
                        <dt>{label}</dt>
                        <dd>
                            {value}
                            {note && <span className={styles.note}>{note}</span>}
                        </dd>
                    </div>
                ))}
            </dl>
            {assumed.length > 0 && (
                <div className={styles.group}>
                    <p className={styles.groupTitle}>Assumed</p>
                    {assumed.map(({ key, text, action }) => (
                        <p key={key} className={styles.line}>
                            {text}
                            {action && (
                                <>
                                    {' '}
                                    <button
                                        type="button"
                                        className={searchStyles.departureAction}
                                        aria-label={`Change ${text}`}
                                        onClick={() => onAct(action, editKindOf(action))}
                                    >
                                        Change
                                    </button>
                                </>
                            )}
                        </p>
                    ))}
                </div>
            )}
            <Lines title="Keep in mind" lines={notes} />
            <Lines title="Inside this total" lines={inside} />
            <Lines title="Left open" lines={open} />
            {sources.length > 0 && (
                <div className={styles.group}>
                    <p className={styles.groupTitle}>
                        {sources.length === 1 ? 'Source' : 'Sources'}
                    </p>
                    {sources.map((source, index) => (
                        <Source key={`${index}:${source.name}`} source={source} />
                    ))}
                </div>
            )}
            <CiteAs text={cite} />
        </section>
    );
};
