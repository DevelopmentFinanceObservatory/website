'use client';

import { useRouter } from 'next/navigation';
import {
    Fragment,
    useCallback,
    useEffect,
    useId,
    useRef,
    useState,
    type KeyboardEvent,
    type ReactNode,
} from 'react';

import Icon from '@/components/atoms/Icon/Icon';
import type { DocsSearchResponse } from '@/lib/docs/search/handler';
import { sendsTypedQuery, track } from '@/lib/events/client';
import { shouldRecordSearch } from '@/lib/events/docsRecord';
import { matchRanges, resultsOfQuery, searchQuery } from '@/lib/docs/search/text';

/**
 * The docs search as a box in the sidebar, with its results in a panel that
 * opens under it and leaves the page in view (GET /api/docs/search,
 * docs/development.md "Docs search"). A page is a row, and its matched
 * sections follow it with the heading path and a short excerpt, the matched
 * words marked. Arrow keys move through the rows, Enter opens one, Escape
 * closes the panel, and Cmd-K, Ctrl-K or "/" puts the cursor in the box. On a
 * phone the box heads the contents drawer, and its panel takes the drawer's
 * width.
 *
 * A search records `docs.search` when the reader opens one of its results,
 * and when the panel closes or the page is hidden on an answered query not yet
 * recorded, unless a newer query is still loading.
 */

const DELAY_MS = 100;
const RETRY_FALLBACK_SECONDS = 30;

type Row = { key: string; url: string; kind: 'page' | 'section'; title: string; path?: string };
type State =
    | { status: 'idle' }
    | { status: 'done'; query: string; rows: Row[] }
    | { status: 'failed'; query: string; text: string };

/** Why the last search gave no results, in words for the reader. */
const failureText = (response: Response | undefined): string => {
    if (!response) {
        return 'The docs search could not be reached. Check your connection and try again.';
    }

    if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After')) || RETRY_FALLBACK_SECONDS;

        return `You have searched too often. Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`;
    }

    if (response.ok) {
        return 'The docs search sent an answer that could not be read. Try again in a moment.';
    }

    return `The docs search failed with status ${response.status}. Try again in a moment.`;
};

const rowsOf = ({ results }: DocsSearchResponse): Row[] =>
    results.flatMap((result, index): Row[] => [
        {
            key: `${index}`,
            url: result.url.replace(/#.*$/, ''),
            kind: 'page',
            title: result.title,
            path: result.section || undefined,
        },
        ...result.sections.map((section, at): Row => ({
            key: `${index}:${at}`,
            url: section.url,
            kind: 'section',
            title: section.excerpt,
            path: section.path.join(' › ') || undefined,
        })),
    ]);

/** `text` with the words of `query` it holds in <mark>. */
const Marked = ({ text, query }: { text: string; query: string }): ReactNode => {
    const parts: ReactNode[] = [];
    let from = 0;

    for (const [start, end] of matchRanges(text, query)) {
        parts.push(
            text.slice(from, start),
            <mark
                key={start}
                className="bg-transparent font-medium text-inherit underline decoration-(--color-sage-dark) decoration-2 underline-offset-2"
            >
                {text.slice(start, end)}
            </mark>,
        );
        from = end;
    }

    parts.push(text.slice(from));

    return parts.map((part, index) => <Fragment key={index}>{part}</Fragment>);
};

// The last answer to a search of the box's text, sent `DELAY_MS` after the
// last keystroke. An earlier request still in flight is abandoned, and its
// answer, or its failure, never reaches the state.
const useDocsSearch = (text: string): State => {
    const [state, setState] = useState<State>({ status: 'idle' });
    const query = searchQuery(text);

    useEffect(() => {
        if (query === '') {
            return;
        }

        const controller = new AbortController();
        const timer = setTimeout(async () => {
            const url = new URL('/api/docs/search', window.location.origin);

            url.searchParams.set('query', query);

            let response: Response | undefined;
            let next: State;

            // An abort rejects the fetch, or the body read when it comes
            // later, so both sit inside the try.
            try {
                response = await fetch(url, { signal: controller.signal });
                next = response.ok
                    ? {
                          status: 'done',
                          query,
                          // The route's own response type (src/lib/docs/search/handler.ts).
                          rows: rowsOf((await response.json()) as DocsSearchResponse),
                      }
                    : { status: 'failed', query, text: failureText(response) };
            } catch {
                next = { status: 'failed', query, text: failureText(response) };
            }

            if (!controller.signal.aborted) {
                setState(next);
            }
        }, DELAY_MS);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [query]);

    // An empty box shows nothing, whatever the last search answered.
    return query === '' ? { status: 'idle' } : state;
};

export const DocsSearchBox = () => {
    const router = useRouter();
    const listId = useId();
    const inputRef = useRef<HTMLInputElement>(null);
    const rootRef = useRef<HTMLDivElement>(null);
    const [text, setText] = useState('');
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const state = useDocsSearch(text);
    // Only rows that answer the box's current query can be selected or opened.
    const rows = resultsOfQuery(text, state.status === 'done' ? state : undefined);
    // While the answer to a new query loads, the panel keeps the last answer,
    // dimmed and inert, so it stays open as the reader types.
    const stale = state.status !== 'idle' && state.query !== searchQuery(text);
    const shownRows = state.status === 'done' ? state.rows : [];
    const showPanel = open && state.status !== 'idle';

    // The last answered query, and the last one `docs.search` recorded.
    const answered = useRef<{ query: string; results: number; failed: boolean } | null>(null);
    const recorded = useRef<string | null>(null);
    const typed = useRef('');

    useEffect(() => {
        typed.current = searchQuery(text);
    }, [text]);

    useEffect(() => {
        if (state.status !== 'idle') {
            answered.current = {
                query: state.query,
                results: state.status === 'done' ? state.rows.length : 0,
                failed: state.status === 'failed',
            };
        }
    }, [state]);

    const record = useCallback((opened?: { url: string; rank: number }) => {
        const last = answered.current;

        if (
            !last ||
            !shouldRecordSearch({
                answered: last.query,
                recorded: recorded.current,
                typed: typed.current,
                opened: opened !== undefined,
            })
        ) {
            return;
        }

        recorded.current = last.query;
        track('docs.search', {
            ...last,
            query: sendsTypedQuery() ? last.query : null,
            opened: opened?.url ?? null,
            rank: opened?.rank ?? null,
        });
    }, []);

    useEffect(() => {
        if (!showPanel) {
            record();
        }
    }, [showPanel, record]);

    // A reload or a closed tab never closes the panel. `record` skips a query already recorded.
    useEffect(() => {
        const onHide = () => record();

        window.addEventListener('pagehide', onHide);

        return () => window.removeEventListener('pagehide', onHide);
    }, [record]);

    // Cmd-K, Ctrl-K or "/" outside a text field puts the cursor in the box.
    useEffect(() => {
        const onKey = (event: globalThis.KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            const typing =
                target?.isContentEditable ||
                ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '');
            const box = inputRef.current;

            if (!box || box.offsetParent === null) {
                return;
            }

            if (
                (event.key === 'k' && (event.metaKey || event.ctrlKey)) ||
                (event.key === '/' && !typing)
            ) {
                event.preventDefault();
                box.focus();
                box.select();
                setOpen(true);
            }
        };
        window.addEventListener('keydown', onKey);

        return () => window.removeEventListener('keydown', onKey);
    }, []);

    // A click outside the box and its panel closes the panel.
    useEffect(() => {
        if (!open) {
            return;
        }

        const onPointer = (event: PointerEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) {
                setOpen(false);
            }
        };

        document.addEventListener('pointerdown', onPointer);

        return () => document.removeEventListener('pointerdown', onPointer);
    }, [open]);

    const go = useCallback(
        (row: Row | undefined, rank: number) => {
            if (!row) {
                return;
            }

            record({ url: row.url, rank });
            setOpen(false);
            inputRef.current?.blur();
            router.push(row.url);
        },
        [router, record],
    );

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'ArrowDown' && rows.length > 0) {
            event.preventDefault();
            setOpen(true);
            setActive((index) => (index + 1) % rows.length);
        } else if (event.key === 'ArrowUp' && rows.length > 0) {
            event.preventDefault();
            setActive((index) => (index - 1 + rows.length) % rows.length);
        } else if (event.key === 'Enter') {
            event.preventDefault();

            // A closed panel shows no row to open.
            if (showPanel) {
                go(rows[active], active);
            }
        } else if (event.key === 'Escape') {
            if (open && text !== '') {
                // Chromium clears a search field on Escape; the first Escape
                // closes the panel and keeps the text.
                event.preventDefault();
                setOpen(false);
            } else {
                setText('');
                inputRef.current?.blur();
            }
        }
    };

    return (
        <div ref={rootRef} className="relative">
            <label className="flex items-center gap-2 rounded border border-(--color-net-mid) px-2.5 py-1.5 text-sm text-fd-muted-foreground transition-colors focus-within:border-(--color-sage-dark)">
                <Icon name="search" className="size-4 shrink-0" />
                <input
                    ref={inputRef}
                    type="search"
                    value={text}
                    placeholder="Search the docs"
                    aria-label="Search the docs"
                    role="combobox"
                    aria-expanded={showPanel}
                    aria-controls={listId}
                    aria-activedescendant={
                        showPanel && !stale && rows[active] ? `${listId}-${active}` : undefined
                    }
                    autoComplete="off"
                    spellCheck={false}
                    className="min-w-0 flex-1 bg-transparent text-fd-foreground outline-none focus-visible:outline-none placeholder:text-fd-muted-foreground [&::-webkit-search-cancel-button]:hidden"
                    onChange={(event) => {
                        setText(event.target.value);
                        setActive(0);
                        setOpen(true);
                    }}
                    onFocus={() => setOpen(true)}
                    onKeyDown={onKeyDown}
                />
                <kbd className="hidden font-(family-name:--font-dm-mono) text-xs lg:inline">⌘K</kbd>
            </label>
            {showPanel && (
                <div
                    aria-busy={stale}
                    className={`absolute top-full left-0 z-50 mt-1 w-[min(calc(28*var(--docs-rem)),calc(100vw-2*var(--docs-rem)))] max-md:w-full rounded border border-(--color-net-mid) bg-(--color-bg) p-1 shadow-lg transition-opacity ${
                        stale ? 'opacity-50' : ''
                    }`}
                >
                    {state.status === 'failed' ? (
                        <p role="status" className="m-0 px-3 py-4 text-sm">
                            {state.text}
                        </p>
                    ) : shownRows.length === 0 ? (
                        <p role="status" className="m-0 px-3 py-4 text-sm">
                            No docs match &ldquo;{state.query}&rdquo;. Try other words.
                        </p>
                    ) : (
                        <ul
                            id={listId}
                            role="listbox"
                            className={`m-0 max-h-[60vh] list-none overflow-y-auto p-0 ${
                                stale ? 'pointer-events-none' : ''
                            }`}
                        >
                            {shownRows.map((row, index) => (
                                <li
                                    key={row.key}
                                    id={`${listId}-${index}`}
                                    role="option"
                                    aria-selected={!stale && index === active}
                                    aria-disabled={stale || undefined}
                                    className={`rounded px-3 py-1.5 text-sm ${
                                        stale ? '' : 'cursor-pointer'
                                    } ${row.kind === 'section' ? 'ps-6' : ''} ${
                                        !stale && index === active ? 'bg-(--color-pointed)' : ''
                                    }`}
                                    onPointerEnter={() => setActive(index)}
                                    onPointerDown={(event) => {
                                        event.preventDefault();

                                        if (!stale) {
                                            go(row, index);
                                        }
                                    }}
                                >
                                    {row.kind === 'page' ? (
                                        <>
                                            <span className="block font-medium text-fd-foreground">
                                                {row.title}
                                            </span>
                                            {row.path && (
                                                <span className="block text-xs text-fd-muted-foreground">
                                                    {row.path}
                                                </span>
                                            )}
                                        </>
                                    ) : (
                                        <>
                                            {row.path && (
                                                <span className="block text-xs font-medium text-fd-muted-foreground">
                                                    {row.path}
                                                </span>
                                            )}
                                            <span className="line-clamp-2 text-fd-muted-foreground">
                                                <Marked text={row.title} query={state.query} />
                                            </span>
                                        </>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
};
