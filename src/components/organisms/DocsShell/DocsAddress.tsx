'use client';

import { useDocsCopy } from './useDocsCopy';

import Icon from '@/components/atoms/Icon/Icon';

/**
 * An address a reader pastes into another app, such as the MCP server's, as
 * one line with a Copy button beside it. The corpus writes it as a `text`
 * fence (remarkAddress in src/lib/docs/source/remark.ts); the page's twin
 * writes it as a labelled line (blocks.ts).
 */
const DocsAddress = ({ address, label }: { address: string; label: string }) => {
    const [state, onClick] = useDocsCopy(() => navigator.clipboard.writeText(address), address, {
        action: 'copy_address',
        label,
    });
    const checked = state === 'copied';

    return (
        <div className="docs-address not-prose">
            <span className="docs-address-label">{label}</span>
            <code className="docs-address-value">{address}</code>
            <button
                type="button"
                className="docs-address-copy"
                onClick={onClick}
                data-checked={checked || undefined}
                aria-label={
                    checked
                        ? 'Copied'
                        : state === 'failed'
                          ? 'Could not copy'
                          : `Copy the ${label.toLowerCase()}`
                }
            >
                <span data-docs-icon aria-hidden="true">
                    <Icon name={checked ? 'check' : 'copy'} />
                </span>
                <span aria-live="polite">
                    {checked ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy'}
                </span>
            </button>
        </div>
    );
};

export default DocsAddress;
