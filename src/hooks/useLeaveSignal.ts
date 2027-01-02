import { useEffect, useRef } from 'react';

/** Makes a signal that aborts when the component unmounts, or when it makes another. */
export const useLeaveSignal = (): (() => AbortSignal) => {
    const controller = useRef<AbortController | null>(null);

    useEffect(() => () => controller.current?.abort(), []);

    return () => {
        controller.current?.abort();
        controller.current = new AbortController();

        return controller.current.signal;
    };
};
