import { ViewTransition } from 'react';

import { ROUTE_TO_DATA, ROUTE_TO_STUDIO } from '@/lib/search/studioHandoff';

/**
 * React drops the root snapshot of a view transition when no boundary changes size, so the move
 * runs on these named layers. A navigation with neither type names nothing and swaps the page at
 * once. The keyframes are in src/styles/_route-move.scss.
 */
const RouteMove = ({
    layer,
    children,
}: {
    layer: 'sheet' | 'under';
    children: React.ReactNode;
}) => {
    const moves = { [ROUTE_TO_STUDIO]: `route-${layer}`, [ROUTE_TO_DATA]: `route-${layer}` };

    return (
        <ViewTransition
            enter={{ ...moves, default: 'none' }}
            exit={{ ...moves, default: 'none' }}
            default="none"
        >
            {children}
        </ViewTransition>
    );
};

export default RouteMove;
