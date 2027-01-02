'use client';

import { useOpenAPI, useServer, type APIPlaygroundProps } from 'fumadocs-openapi';
import { useOperation } from 'fumadocs-openapi/operation';
import { useEffect, useRef, useState } from 'react';

import { apisCall, globalFetch } from '@/lib/apis/call';
import { requestExample, requestTarget } from '@/lib/docs/reference/requestSample';

/**
 * DocsTryIt → the "Try it" box of one API reference operation, drawn as a
 * pair to the code samples panel beside it: a head line with "Try it", the
 * method and the path (the path and query editable when the operation takes
 * parameters or no body), an editable JSON body, and a Send button. The path,
 * query and body start from the document's examples, else from placeholders
 * and a skeleton of the request schema (requestTarget, requestExample). The call goes
 * through the page's `proxyUrl` (src/app/api/docs/playground) the way
 * Fumadocs' playground fetcher sends it: a POST to the proxy carrying the
 * call's absolute URL in `url` and its method in `method`, with the reader's
 * cookies, so it counts against the reader's own visitor allowance. The result shows the status,
 * the time taken and the body, pretty-printed when it is JSON; an event
 * stream shows its raw text as it arrives.
 */

// The box and its head match the code samples' panel (figure.shiki and its
// head in docs.css): the same border, corner, 2.25rem head on the pointed
// colour, 1rem side padding and DM Mono label.
const BOX =
    'not-prose mb-10 overflow-hidden rounded-lg border border-(--color-net-mid) bg-fd-card text-sm';
const HEAD =
    'flex h-9 items-center gap-3 border-(--color-net-mid) bg-(--color-pointed) px-4 not-last:border-b';
const LABEL =
    'shrink-0 font-(family-name:--font-dm-mono) text-xs tracking-[0.05em] uppercase text-fd-muted-foreground';
const MONO = 'font-(family-name:--font-dm-mono) text-[calc(0.8125*var(--docs-rem))]';
const SEND =
    'inline-flex h-7 shrink-0 items-center rounded-md border border-(--color-net-mid) bg-transparent px-3 text-sm font-medium text-fd-foreground transition-colors duration-100 hover:bg-(--color-pointed) disabled:opacity-60';
const OUTPUT = `${MONO} m-0 max-h-96 overflow-auto border-t border-(--color-net-mid) px-4 py-3 leading-5 whitespace-pre`;

// The longest the box waits for a response's status and headers. An event
// stream's body then runs until the server ends it or the reader sends again.
const TIMEOUT_MS = 60_000;
const BODY_MAX_ROWS = 18;

type Result =
    | { kind: 'error'; message: string }
    | {
          kind: 'response';
          status: number;
          statusText: string;
          ms: number | undefined;
          body: string;
      };

const isText = (mediaType: string): boolean =>
    mediaType === '' ||
    mediaType.startsWith('text/') ||
    /[/+]json$/.test(mediaType) ||
    mediaType.endsWith('/xml');

const pretty = (text: string, mediaType: string): string => {
    if (!/[/+]json$/.test(mediaType)) {
        return text;
    }

    try {
        return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
        return text;
    }
};

const rowsOf = (text: string): number =>
    Math.min(BODY_MAX_ROWS, Math.max(3, text.split('\n').length));

const DocsTryIt = ({ path, method }: APIPlaygroundProps) => {
    const { requestBody, parameters } = useOperation();
    const { proxyUrl, doc } = useOpenAPI();
    const { resolveUrl } = useServer();
    const bodyMediaType = Object.keys(requestBody?.content ?? {}).find((type) =>
        /[/+]json$/.test(type),
    );
    const hasJsonBody = bodyMediaType !== undefined;
    const hasParams = parameters.some((group) => group.in === 'path' || group.in === 'query');
    const editablePath = !requestBody || hasParams;

    const [target, setTarget] = useState(() =>
        requestTarget(
            path,
            parameters.flatMap((group) => group.items),
            doc.resolve,
        ),
    );
    const [body, setBody] = useState(() =>
        bodyMediaType
            ? JSON.stringify(
                  requestExample(requestBody?.content[bodyMediaType], doc.resolve) ?? {},
                  null,
                  2,
              )
            : '',
    );
    const [result, setResult] = useState<Result>();
    const [sending, setSending] = useState(false);
    const controller = useRef<AbortController | null>(null);

    useEffect(() => () => controller.current?.abort(), []);

    const methodName = method.toUpperCase();

    const send = async () => {
        if (hasJsonBody) {
            try {
                JSON.parse(body);
            } catch (error) {
                setResult({
                    kind: 'error',
                    message: `The body is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
                });

                return;
            }
        }

        // Only the path holds placeholders: a query value may contain braces.
        const placeholder = /\{([^}]+)\}/.exec(target.split('?', 1)[0]!);

        if (placeholder) {
            setResult({
                kind: 'error',
                message: `Replace {${placeholder[1]}} in the path with a value.`,
            });

            return;
        }

        controller.current?.abort();
        const abort = new AbortController();
        controller.current = abort;

        const callUrl = resolveUrl(target.replace(/^\/?/, '/'));
        const requestUrl = new URL(proxyUrl ?? callUrl, window.location.href);

        if (proxyUrl) {
            requestUrl.searchParams.set('url', callUrl);
            requestUrl.searchParams.set('method', methodName);
        }

        const headers = new Headers();

        if (bodyMediaType) {
            headers.set('Content-Type', bodyMediaType);
        }

        setSending(true);
        setResult(undefined);
        const start = performance.now();
        const timeout = new AbortController();
        const timer = setTimeout(
            () => timeout.abort(new DOMException('No response within 60 s.', 'TimeoutError')),
            TIMEOUT_MS,
        );

        try {
            const response = await apisCall(globalFetch, requestUrl, {
                method: proxyUrl ? 'POST' : methodName,
                headers,
                body: hasJsonBody ? body : undefined,
                cache: 'no-cache',
                signal: AbortSignal.any([abort.signal, timeout.signal]),
            });

            clearTimeout(timer);
            const mediaType = (response.headers.get('content-type') ?? '')
                .split(';')[0]!
                .trim()
                .toLowerCase();
            const head = {
                kind: 'response' as const,
                status: response.status,
                statusText: response.statusText,
            };

            if (mediaType === 'text/event-stream' && response.body) {
                const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
                let text = '';

                setResult({ ...head, ms: undefined, body: '' });

                for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
                    text += chunk.value;
                    setResult({ ...head, ms: undefined, body: text });
                }

                setResult({ ...head, ms: performance.now() - start, body: text });
            } else if (isText(mediaType)) {
                const text = await response.text();

                setResult({
                    ...head,
                    ms: performance.now() - start,
                    body: pretty(text, mediaType),
                });
            } else {
                const size = (await response.arrayBuffer()).byteLength;

                setResult({
                    ...head,
                    ms: performance.now() - start,
                    body: `${mediaType} response, ${size.toLocaleString('en-GB')} bytes.`,
                });
            }
        } catch (error) {
            if (abort.signal.aborted) {
                return;
            }

            setResult({
                kind: 'error',
                message: `The call failed: ${error instanceof Error ? error.message : String(error)}`,
            });
        } finally {
            clearTimeout(timer);

            if (controller.current === abort) {
                setSending(false);
            }
        }
    };

    // An operation without a JSON body is one row: Send ends the head line.
    const sendButton = (
        <button type="button" className={SEND} disabled={sending} onClick={() => void send()}>
            {sending ? 'Sending…' : 'Send'}
        </button>
    );

    return (
        <section aria-label="Try it" className={BOX}>
            <div className={HEAD}>
                <span className={LABEL}>Try it</span>
                <span className={`${MONO} shrink-0 font-medium`}>{methodName}</span>
                {editablePath ? (
                    <input
                        aria-label="Path and query"
                        className={`${MONO} -mx-1 min-w-0 flex-1 rounded-sm bg-transparent px-1 py-0.5 text-fd-foreground`}
                        spellCheck={false}
                        value={target}
                        onChange={(event) => setTarget(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                void send();
                            }
                        }}
                    />
                ) : (
                    <code className={`${MONO} min-w-0 flex-1 truncate`}>{target}</code>
                )}
                {!hasJsonBody && sendButton}
            </div>
            {hasJsonBody && (
                <textarea
                    aria-label="Request body (JSON)"
                    className={`${MONO} block max-h-[calc(28*var(--docs-rem))] w-full resize-y bg-transparent px-4 py-3 leading-5 text-fd-foreground`}
                    spellCheck={false}
                    rows={rowsOf(body)}
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                />
            )}
            {hasJsonBody && <div className="flex justify-end px-4 pb-3">{sendButton}</div>}
            {result?.kind === 'error' && (
                <p
                    role="alert"
                    className="m-0 border-t border-(--color-net-mid) px-4 py-3 text-(--color-red)"
                >
                    {result.message}
                </p>
            )}
            {result?.kind === 'response' && (
                <div aria-live="polite">
                    <p
                        className={`${MONO} m-0 flex gap-3 border-t border-(--color-net-mid) px-4 py-2 text-fd-muted-foreground`}
                    >
                        <span className="font-medium text-fd-foreground">
                            {result.status} {result.statusText}
                        </span>
                        {result.ms !== undefined && <span>{Math.round(result.ms)} ms</span>}
                    </p>
                    <pre className={OUTPUT}>{result.body}</pre>
                </div>
            )}
        </section>
    );
};

export default DocsTryIt;
