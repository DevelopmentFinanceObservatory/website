'use client';

import Link, { useLinkStatus } from 'next/link';

import styles from './RouteArrival.module.scss';

import { track } from '@/lib/events/client';
import { routeBackHref } from '@/lib/search/searchEvents';
import { ROUTE_TO_DATA } from '@/lib/search/studioHandoff';

// The link does not prefetch, so the page can take a moment to answer the press.
const BackLabel = () => {
    const { pending } = useLinkStatus();

    return <span className={pending ? styles.pending : undefined}>Search the data instead</span>;
};

/**
 * The way back is a new history entry, and Back from it returns to Studio without asking the
 * question again.
 */
const RouteArrival = ({ question, traceId }: { question: string; traceId: string | null }) => (
    <p className={styles.arrival}>
        Moved here from Get Data because it needs analysis.{' '}
        <Link
            href={routeBackHref(question)}
            prefetch={false}
            transitionTypes={[ROUTE_TO_DATA]}
            className={styles.back}
            onClick={() => track('studio.route_back', { traceId })}
        >
            <BackLabel />
        </Link>
    </p>
);

export default RouteArrival;
