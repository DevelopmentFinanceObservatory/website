'use client';

import { useEffect, useState } from 'react';

import Button from '@/components/atoms/Button/Button';

type CopyState = 'idle' | 'copied' | 'failed';

const LABEL: Record<CopyState, string> = {
    idle: 'Copy as Markdown',
    copied: 'Copied',
    failed: 'Could not copy',
};

const SHOWN_MS = 2000;

const CopyMarkdownButton = ({
    markdown,
    className,
}: {
    markdown: () => string;
    className?: string;
}) => {
    const [state, setState] = useState<CopyState>('idle');

    useEffect(() => {
        if (state === 'idle') {
            return;
        }

        const timer = setTimeout(() => setState('idle'), SHOWN_MS);

        return () => clearTimeout(timer);
    }, [state]);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(markdown());
            setState('copied');
        } catch (error) {
            setState('failed');
            console.error('roadmap_copy_failed', { error });
        }
    };

    return (
        <Button
            variant="bordered"
            small
            icon={state === 'copied' ? 'check' : 'copy'}
            className={className}
            onClick={copy}
            aria-live="polite"
        >
            {LABEL[state]}
        </Button>
    );
};

export default CopyMarkdownButton;
