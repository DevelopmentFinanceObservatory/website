'use client';

import { useCallback, useEffect, useRef } from 'react';

type TurnstileApi = {
    render: (element: HTMLElement, options: Record<string, unknown>) => string;
    remove: (widgetId: string) => void;
};

declare global {
    interface Window {
        turnstile?: TurnstileApi;
    }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

// next/script keeps a failed load, so a later mount could not try again.
let loading: Promise<void> | null = null;
const loadTurnstile = (): Promise<void> =>
    (loading ??= new Promise((resolve, reject) => {
        const script = document.createElement('script');

        script.src = SCRIPT_SRC;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => {
            script.remove();
            loading = null;
            reject(new Error('The Turnstile script did not load.'));
        };
        document.head.append(script);
    }));

type TurnstileProps = {
    siteKey: string;
    /** A fresh token, or null once it expires or the check fails. */
    onToken: (token: string | null) => void;
    /** The script did not load (offline, blocked) or the check failed, so no token will come until it recovers. */
    onUnavailable: () => void;
    /** Cloudflare asks the visitor to act. */
    onInteraction?: () => void;
};

/**
 * Cloudflare Turnstile, the bot check in front of every email sign-in
 * code. It stays invisible unless Cloudflare wants an interaction. A token
 * is good for one request, so remount the widget (change its `key`) to get
 * the next one.
 */
const Turnstile = ({ siteKey, onToken, onUnavailable, onInteraction }: TurnstileProps) => {
    const container = useRef<HTMLDivElement>(null);
    const widget = useRef<string | null>(null);
    const handlers = useRef({ onToken, onUnavailable, onInteraction });

    useEffect(() => {
        handlers.current = { onToken, onUnavailable, onInteraction };
    });

    const render = useCallback(() => {
        if (!container.current || !window.turnstile || widget.current) {
            return;
        }

        widget.current = window.turnstile.render(container.current, {
            sitekey: siteKey,
            appearance: 'interaction-only',
            callback: (token: string) => handlers.current.onToken(token),
            'before-interactive-callback': () => handlers.current.onInteraction?.(),
            'expired-callback': () => handlers.current.onToken(null),
            'error-callback': () => {
                handlers.current.onToken(null);
                handlers.current.onUnavailable();
            },
        });
    }, [siteKey]);

    useEffect(() => {
        let left = false;

        loadTurnstile().then(
            () => {
                if (!left) render();
            },
            () => {
                if (!left) handlers.current.onUnavailable();
            },
        );

        return () => {
            left = true;

            if (widget.current) {
                window.turnstile?.remove(widget.current);
                widget.current = null;
            }
        };
    }, [render]);

    return <div ref={container} />;
};

export default Turnstile;
