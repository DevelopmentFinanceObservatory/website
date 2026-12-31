'use client';

import { Fragment, useEffect } from 'react';

import Icon from '@/components/atoms/Icon/Icon';
import type { ApiOperation, ApiSurface } from '@/lib/docs/reference/reference';

import DocsLink from './DocsLink';

// A long path breaks only after a slash, so a segment stays whole.
const PathText = ({ path }: { path: string }) =>
    path.split('/').map((segment, index) => (
        <Fragment key={index}>
            {index > 0 ? (
                <>
                    /<wbr />
                </>
            ) : null}
            {segment}
        </Fragment>
    ));

const operationAnchor = (operation: ApiOperation): string => operation.slugs.join('-');

const surfaceAnchor = (surface: ApiSurface): string =>
    surface.operations[0]?.surface ?? surface.name.toLowerCase();

const countLabel = (count: number): string =>
    `${count} ${count === 1 ? 'operation' : 'operations'}`;

// Open the surface holding the element the URL hash names. Chrome opens a
// closed <details> on fragment navigation and in-page find; other browsers
// do not, so this covers the hash on load and on every change.
const useOpenHashTarget = () => {
    useEffect(() => {
        const open = () => {
            const id = decodeURIComponent(window.location.hash.slice(1));
            const details = id ? document.getElementById(id)?.closest('details') : null;

            if (details && !details.open) {
                details.open = true;
                document.getElementById(id)?.scrollIntoView();
            }
        };

        open();
        window.addEventListener('hashchange', open);

        return () => window.removeEventListener('hashchange', open);
    }, []);
};

const Surface = ({ surface, description }: { surface: ApiSurface; description?: string }) => {
    return (
        <details id={surfaceAnchor(surface)} className="docs-api-surface">
            <summary>
                <Icon name="chevron-down" className="docs-api-surface-chevron" />
                <span className="docs-api-surface-head">
                    <span className="docs-api-surface-title">
                        <h2>{surface.name}</h2>
                        <span className="docs-api-surface-count">
                            {countLabel(surface.operations.length)}
                        </span>
                    </span>
                    {description ? (
                        <span className="docs-api-surface-description">{description}</span>
                    ) : null}
                </span>
            </summary>
            <ul className="docs-api-operations">
                {surface.operations.map((operation) => (
                    <li key={operation.url} id={operationAnchor(operation)}>
                        <DocsLink href={operation.url} className="docs-api-operation-link">
                            <span className="docs-api-method">
                                {operation.method.toUpperCase()}
                            </span>
                            <span className="docs-api-path">
                                <PathText path={operation.path} />
                            </span>
                        </DocsLink>
                        <span className="docs-api-operation-name">{operation.title}</span>
                    </li>
                ))}
            </ul>
        </details>
    );
};

/**
 * The API reference index: one closed <details> per surface with its
 * operation count and description, opening to its operations as method and
 * path beside the operation's name. `descriptions` maps a surface name to its OpenAPI tag description.
 */
const DocsApiIndex = ({
    surfaces,
    descriptions,
}: {
    surfaces: ApiSurface[];
    descriptions: Record<string, string>;
}) => {
    useOpenHashTarget();

    return (
        <div className="not-prose docs-wide docs-api-index">
            {surfaces.map((surface) => (
                <Surface
                    key={surface.name}
                    surface={surface}
                    description={descriptions[surface.name]}
                />
            ))}
        </div>
    );
};

export default DocsApiIndex;
