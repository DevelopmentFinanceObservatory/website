import Link from 'next/link';
import type { ReactNode } from 'react';

import styles from './LibraryArtifact.module.scss';
import SetReplacement from './SetReplacement';

import Button from '@/components/atoms/Button/Button';
import Icon from '@/components/atoms/Icon/Icon';
import PageFade from '@/components/molecules/PageFade/PageFade';
import PageHero from '@/components/molecules/PageHero/PageHero';
import {
    artifactPath,
    libraryDate,
    type ReplacementChoice,
    type WithdrawnArtifact as Withdrawn,
} from '@/lib/library/artifact';

/**
 * What a withdrawn artifact's address shows. Its title and its text are erased, and the address
 * stays, so that a citation to it leads somewhere that says what happened. `replacementLost` tells
 * an admin the replacement their withdrawal named was withdrawn first.
 * An artifact still on show whose data was withdrawn passes no `artifact`. Its address shows none
 * of its text, which can state the data's figures.
 */
const WithdrawnArtifact = ({
    artifact,
    replacements,
    replacementLost = false,
    edit,
}: {
    artifact?: Withdrawn;
    replacements?: readonly ReplacementChoice[];
    replacementLost?: boolean;
    edit?: ReactNode;
}) => (
    <section className={styles.section}>
        <PageHero tone="dark" boxMinHeight={220}>
            <Link href="/library" prefetch={false} className={styles.back}>
                <span className={styles.backIcon} aria-hidden="true">
                    <Icon name="arrow" />
                </span>
                Library
            </Link>
            <h1 className={styles.title}>
                {artifact
                    ? 'Withdrawn from the Library'
                    : 'The data behind this page was withdrawn.'}
            </h1>
            {artifact && (
                <p className={styles.lead}>
                    This artifact was withdrawn from the Library on{' '}
                    {libraryDate(artifact.withdrawnAt)}.
                </p>
            )}
        </PageHero>
        <div className={styles.withdrawn}>
            {artifact?.replacement && (
                <p className={styles.replacedBy}>
                    Replaced by{' '}
                    <Link href={artifactPath(artifact.replacement.slug)} prefetch={false}>
                        {artifact.replacement.title}
                    </Link>
                </p>
            )}
            <Button href="/library" prefetch={false} variant="dark" icon="arrow">
                Browse the Library
            </Button>
            {edit}
            {artifact && replacements && (
                <SetReplacement
                    id={artifact.id}
                    replacedBy={artifact.replacedBy}
                    replacement={artifact.replacement}
                    lost={replacementLost && artifact.replacedBy === null}
                    choices={replacements}
                />
            )}
        </div>
        <PageFade />
    </section>
);

export default WithdrawnArtifact;
