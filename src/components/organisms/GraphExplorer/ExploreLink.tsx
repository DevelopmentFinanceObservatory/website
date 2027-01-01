'use client';

import Link from 'next/link';

import { useCarried, useModel, useOptionalExplore } from './ExploreContext';
import styles from './ExploreLink.module.scss';
import { useListOrigins } from './ListToggle';

import { exploreHref, type ExploreView } from '@/lib/graphExplorer/explore';

type ExploreLinkProps = {
    view: ExploreView;
    children: React.ReactNode;
    className?: string;
    current?: boolean;
};

/** A link to an Explore view that keeps the carried parameters. Inside GraphExplorer a plain click
 *  moves within the page through history. A plain anchor keeps Next from prefetching the dynamic
 *  page for every link. */
export const ExploreLink = ({ view, children, className, current }: ExploreLinkProps) => {
    const navigation = useOptionalExplore();
    const carried = useCarried();
    const ariaCurrent = current ? 'page' : undefined;

    if (!navigation) {
        return (
            <Link
                href={exploreHref({ view, ...carried })}
                prefetch={false}
                className={className}
                aria-current={ariaCurrent}
            >
                {children}
            </Link>
        );
    }

    const onClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
        ) {
            return;
        }
        event.preventDefault();
        navigation.go(view);
    };

    return (
        <a
            href={navigation.hrefFor(view)}
            onClick={onClick}
            className={className}
            aria-current={ariaCurrent}
        >
            {children}
        </a>
    );
};

const ORIGIN_TAGS: ReadonlyMap<string, { readonly text: string; readonly name: string }> = new Map([
    ['base', { text: 'base', name: 'base Data Commons' }],
    ['un_system', { text: 'UN', name: 'the UN System Data Commons' }],
]);

const DFO_TAG = { text: 'DFO', name: 'the DFO' };

/** The origin tag after a name, from its `declared_by`, for base Data Commons and the UN System
 *  Data Commons. The DFO gets "DFO" only when `dfo` is set. A leading space separates the tag from
 *  the name. */
export const OriginTag = ({
    declaredBy,
    dataset = false,
    dfo = false,
    trail = '',
}: {
    declaredBy: string | null | undefined;
    dataset?: boolean;
    dfo?: boolean;
    trail?: string;
}) => {
    const tag = dfo && declaredBy === 'dfo' ? DFO_TAG : ORIGIN_TAGS.get(declaredBy ?? '');
    if (tag === undefined) return trail;
    const pill = (
        <span className={styles.tag} title={`${dataset ? 'Data from' : 'Declared by'} ${tag.name}`}>
            {tag.text}
        </span>
    );
    return (
        <>
            {' '}
            {trail === '' ? (
                pill
            ) : (
                <span className={styles.trailed}>
                    {pill}
                    {trail}
                </span>
            )}
        </>
    );
};

const differsFromHome = (origin: string | null, home: 'base' | 'un_system' | null): boolean =>
    origin === 'dfo' ? home !== null : origin !== home;

/** A term or dataset by its label, or by `name`, linking to its view. `home` is the origin of the
 *  dataset whose terms the link sits among (null for a DFO dataset): the tag then shows only where
 *  the term's origin differs from it. `trail` punctuation follows the tag with no break or space
 *  before it. */
export const TermLink = ({
    id,
    name,
    className,
    home,
    trail = '',
}: {
    id: string;
    name?: string;
    className?: string;
    home?: 'base' | 'un_system' | null;
    trail?: string;
}) => {
    const model = useModel();
    const origins = useListOrigins(model);
    const view: ExploreView = model.dataset(id) ? { kind: 'dataset', id } : { kind: 'node', id };
    const origin = origins.term(id);
    const tagged = home === undefined || differsFromHome(origin, home);

    return (
        <>
            <ExploreLink view={view} className={className ?? styles.term}>
                {name ?? model.label(id)}
            </ExploreLink>
            {tagged ? (
                <OriginTag declaredBy={origin} dfo={home !== undefined} trail={trail} />
            ) : (
                trail
            )}
        </>
    );
};
