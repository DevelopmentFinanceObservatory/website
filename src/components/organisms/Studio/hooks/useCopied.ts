'use client';

import { useEffect, useState } from 'react';

export const useCopied = () => {
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (!copied) {
            return;
        }

        const timer = window.setTimeout(() => setCopied(false), 1400);

        return () => window.clearTimeout(timer);
    }, [copied]);

    const copy = async (text: string): Promise<boolean> => {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);

            return true;
        } catch {
            return false;
        }
    };

    return { copied, copy };
};
