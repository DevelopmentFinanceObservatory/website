'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { urlAfterWrite } from './urlAfterWrite';

type UrlParamOptions = {
    // 'push' adds a history entry, so Back undoes the write.
    history?: 'replace' | 'push';
    alongside?: Record<string, string>;
};

/** `serialize` returns null to drop the param, so the default state leaves the URL clean. */
export const useUrlParam = <T>(
    key: string,
    parse: (raw: string | null) => T,
    serialize: (value: T) => string | null,
    { history = 'replace', alongside }: UrlParamOptions = {},
): [T, (next: T) => void] => {
    const params = useSearchParams();
    const raw = params.get(key);
    const [value, setValue] = useState<T>(() => parse(raw));

    // A ref, since callers pass `parse` inline and the sync below must not re-run on every render.
    const parseRef = useRef(parse);

    useEffect(() => {
        parseRef.current = parse;
    }, [parse]);

    // The sync below skips the param as last written here, so text the serialiser trims stays as
    // typed and a late router commit does not flicker the value.
    const written = useRef<{ raw: string | null } | null>(null);

    // Next patches pushState and replaceState, so `params` follows this hook's own writes too.
    useEffect(() => {
        if (written.current && written.current.raw === raw) {
            return;
        }

        written.current = null;
        setValue(parseRef.current(raw));
    }, [key, raw]);

    const set = useCallback(
        (next: T) => {
            setValue(next);

            const serialized = serialize(next);

            written.current = { raw: serialized || null };

            // An unchanged param takes no entry, so Back never lands where it already is.
            const url = urlAfterWrite(window.location.href, key, serialized, alongside);

            if (!url) {
                return;
            }

            if (history === 'push') {
                window.history.pushState(null, '', url);
            } else {
                window.history.replaceState(null, '', url);
            }
        },
        [key, serialize, history, alongside],
    );

    return [value, set];
};
