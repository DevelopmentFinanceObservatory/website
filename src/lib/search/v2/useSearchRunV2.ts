'use client';

/**
 * One v2 search run (route 4's answer stream) and the actions on its parts,
 * as run.ts's state. See run.ts for the phases, the Studio route and how an
 * action's part shows in place.
 *
 * - `run(question, { studioRouting })` asks a typed question; `studioRouting`
 *   asks for the Studio route. `ask(request)` runs an alternative's own
 *   route 4 request as given. Either replaces the run, aborting everything
 *   in flight: the stream, every part action and every preview read.
 * - `dataset(index, id)` asks route 4 for dataset `id`'s described part and
 *   shows it at `index`. `edit(index, edit)` posts the edit to route 5 and
 *   does the same for the dataset it stored. `askPart(index, request)` sends
 *   route 4 a part's own one-part request and shows the part it answers at
 *   `index`. Each leaves every other part as it is. A second action on an
 *   index aborts the first.
 * - `options(dataset, role, pageToken?, currency?)` reads a page of a role's
 *   options (route 7), `currency` naming whose base years `base_year`
 *   lists, once per dataset, role, currency and page within a run, only
 *   when asked, with whether the page is `complete`. A page route 7 answers
 *   `partial: true`, cut short by a read that did not finish, is read again
 *   next time, as is a page whose read failed, but for a refusal that stands
 *   (run.ts's isFinal), which is kept as the page's answer. A new run or a
 *   reset reads every page afresh. Each run's
 *   `options` is a new function, so a picker keyed on it (useOptionPicker)
 *   starts over with the run. A read is cancelled by a new run, a reset,
 *   leaving the page, and a read of another page of the same list.
 * - `preview(dataset)` reads the first page of a dataset's rows into
 *   `previews`, only when asked: route 8 for the stored version, waiting
 *   PREVIEW_WAIT_SECONDS, then route 11, each within PREVIEW_DEADLINE_MS. A
 *   202 names a build job: the preview waits the `Retry-After` and reads the
 *   job (route 12) until PREVIEW_JOB_DEADLINE_MS, and keeps the job, so a
 *   preview asked again joins it and posts no new version request. One read
 *   per dataset in a run; a failed read can be asked again.
 * - `move` is what the page does with the Studio route (routeMoveV2): it
 *   holds from `interpretation` on, before any part.
 *
 * A definite part's own `preview` object is its latest reading; the answer
 * carries no rows, and a run reads none unless `preview` asks.
 *
 * A stream that stalls or is cut fails the run (stream.ts's
 * AnswerStreamError), as does a problem.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import {
    DatasetsRequestError,
    type OptionsRead,
    postEdit,
    PreviewPendingError,
    readOptionsPage,
    readPreviewJob,
    readRows,
    requestPreviewVersion,
} from './datasets.ts';
import {
    datasetRequest,
    IDLE_RUN,
    isFinal,
    questionRequest,
    type RunEvent,
    type RunFailure,
    runReducer,
    shownParts,
    routeMoveV2,
} from './run.ts';
import { refusalRetryable } from '../refusalRetryable.ts';
import { AnswerStreamError, type AnswerStreamRequest, resolveStreamV2 } from './stream.ts';
import type { AnswerRequest, Edit, Problem, SpecId } from './types.ts';

/** The longest a preview's version request and rows read take together. */
export const PREVIEW_DEADLINE_MS = 10_000;

/** The longest a preview follows a pending version's job, from the 202. A
 *  preview that runs out keeps the job, and asking again reads it. */
export const PREVIEW_JOB_DEADLINE_MS = 60_000;

/** Resolves after `ms`, or rejects with the reason of `signal` once it aborts. */
const pause = (ms: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(signal.reason);

            return;
        }

        if (ms <= 0) {
            resolve();

            return;
        }

        const timer = setTimeout(() => {
            signal.removeEventListener('abort', stop);
            resolve();
        }, ms);
        const stop = () => {
            clearTimeout(timer);
            reject(signal.reason);
        };

        signal.addEventListener('abort', stop, { once: true });
    });

const isAbort = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError';

/** What a request asks, for a message: its base dataset, or its words. */
const askKeyOf = (request: AnswerRequest): string =>
    request.base !== undefined
        ? request.base
        : request.question !== undefined
          ? request.question
          : request.parts.map((part) => part.text).join('; ');

const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** A refusal on the version path (versionRequest.ts's VersionPathError):
 *  an Error with the HTTP status and the problem's code. */
const isStatusError = (
    error: unknown,
): error is Error & { status: number; code: unknown; problem?: Problem } =>
    error instanceof Error && 'status' in error && typeof error.status === 'number';

/**
 * `error` as a RunFailure: the problem when the API sent one, or a status
 * and code; an unreadable failure with the status for a response with
 * neither; else a stream, preview or transport failure.
 */
export const failureOf = (error: unknown): RunFailure => {
    if (error instanceof AnswerStreamError) {
        return { kind: 'transport', code: error.code, message: error.message };
    }

    if (error instanceof DatasetsRequestError && error.problem) {
        return { kind: 'problem', problem: error.problem, status: error.status };
    }

    if (error instanceof PreviewPendingError) {
        return { kind: 'transport', code: 'building', message: error.message };
    }

    if (error instanceof Error && error.name === 'TimeoutError') {
        return { kind: 'transport', code: 'timeout', message: error.message };
    }

    if (isStatusError(error)) {
        const { status, code, problem } = error;

        if (problem) return { kind: 'problem', problem, status };

        return typeof code === 'string' && code
            ? {
                  kind: 'problem',
                  problem: {
                      type: 'about:blank',
                      code,
                      action: refusalRetryable(error, status) ? 'retry' : 'stop',
                      status,
                      detail: error.message,
                  },
                  status,
              }
            : { kind: 'transport', code: 'unreadable', message: error.message, status };
    }

    return {
        kind: 'transport',
        code: 'network',
        message: errorMessage(error),
    };
};

export const useSearchRunV2 = ({
    guestOutOfPrompts = false,
}: { guestOutOfPrompts?: boolean } = {}) => {
    const [state, setState] = useState(IDLE_RUN);

    // Each run has a number; a callback from an older run sends nothing.
    const runOp = useRef(0);
    const runController = useRef<AbortController | null>(null);
    // Per part index: the latest action's number and controller.
    const partOps = useRef(new Map<number, { op: number; controller: AbortController }>());
    // The datasets this run has asked a preview of.
    const previewed = useRef(new Set<SpecId>());
    // The job path of each dataset whose preview got a 202. A preview asked
    // again reads the job and posts no new version request.
    const previewJobs = useRef(new Map<SpecId, string>());
    // Route 7's reads in flight, by the list they read (dataset, role and
    // currency): a read of another page of the list takes the place of one
    // still open, and a new run, a reset or leaving the page ends them all.
    const optionReads = useRef(new Map<string, { key: string; controller: AbortController }>());
    // Route 7's pages read in this run; a new run or a reset starts empty.
    const [optionPages, setOptionPages] = useState(() => new Map<string, Promise<OptionsRead>>());

    const stopOptionReads = useCallback(() => {
        for (const { controller } of optionReads.current.values()) {
            controller.abort();
        }

        optionReads.current.clear();
    }, []);

    useEffect(
        () => () => {
            runController.current?.abort();
            stopOptionReads();

            for (const { controller } of partOps.current.values()) {
                controller.abort();
            }
        },
        [stopOptionReads],
    );

    const sender = useCallback((op: number) => {
        return (event: RunEvent) => {
            if (runOp.current === op) {
                setState((prev) => runReducer(prev, event));
            }
        };
    }, []);

    const startRun = useCallback(
        (request: AnswerStreamRequest) => {
            runController.current?.abort();

            for (const { controller } of partOps.current.values()) {
                controller.abort();
            }

            partOps.current.clear();
            previewed.current = new Set();
            previewJobs.current = new Map();
            stopOptionReads();
            setOptionPages(new Map());

            const controller = new AbortController();
            const op = runOp.current + 1;

            runController.current = controller;
            runOp.current = op;

            const send = sender(op);

            send({ type: 'start', request });

            resolveStreamV2(request, {
                signal: controller.signal,
                onEvent: (event) => send({ type: 'event', event }),
            })
                .then((outcome) => send({ type: 'outcome', outcome }))
                .catch((error: unknown) => {
                    if (!isAbort(error)) {
                        send({ type: 'failed', failure: failureOf(error) });
                    }
                });
        },
        [sender, stopOptionReads],
    );

    const run = useCallback(
        (question: string, { studioRouting = false }: { studioRouting?: boolean } = {}) =>
            startRun(questionRequest(question, { studioRouting })),
        [startRun],
    );

    const ask = useCallback((request: AnswerStreamRequest) => startRun(request), [startRun]);

    /** Abort the action in flight at `index` and start another; its sender
     *  sends nothing once a newer action or run has started. */
    const beginPart = useCallback(
        (index: number) => {
            const op = runOp.current;
            const runSignal = runController.current?.signal;
            const previous = partOps.current.get(index);

            previous?.controller.abort();

            const controller = new AbortController();
            const partOp = (previous?.op ?? 0) + 1;

            partOps.current.set(index, { op: partOp, controller });

            const signal = runSignal
                ? AbortSignal.any([runSignal, controller.signal])
                : controller.signal;
            const runSend = sender(op);
            const send = (event: RunEvent) => {
                if (partOps.current.get(index)?.op === partOp) {
                    runSend(event);
                }
            };

            return { op, signal, send };
        },
        [sender],
    );

    const answerPart = useCallback(
        async (
            index: number,
            request: AnswerRequest,
            { signal, send }: ReturnType<typeof beginPart>,
        ) => {
            const outcome = await resolveStreamV2(request, { signal });

            if (outcome.kind === 'problem') {
                send({
                    type: 'partFailed',
                    index,
                    failure: { kind: 'problem', problem: outcome.problem, status: outcome.status },
                });

                return;
            }

            const [part] = outcome.answer.parts;

            if (!part) {
                send({
                    type: 'partFailed',
                    index,
                    failure: {
                        kind: 'transport',
                        code: 'unreadable',
                        message: `The answer for ${askKeyOf(request)} has no part.`,
                    },
                });

                return;
            }

            send({ type: 'partAnswered', index, part });
        },
        [],
    );

    const dataset = useCallback(
        (index: number, id: SpecId) => {
            const started = beginPart(index);

            started.send({ type: 'partDataset', index, dataset: id });
            answerPart(index, datasetRequest(id), started).catch((error: unknown) => {
                if (!isAbort(error)) {
                    started.send({ type: 'partFailed', index, failure: failureOf(error) });
                }
            });
        },
        [beginPart, answerPart],
    );

    const edit = useCallback(
        (index: number, change: Edit) => {
            const started = beginPart(index);
            const { signal, send } = started;

            send({ type: 'partEdit', index });

            (async () => {
                const stored = await postEdit(change, { signal });

                send({ type: 'partStored', index, stored });

                if (!stored.id) {
                    send({
                        type: 'partFailed',
                        index,
                        failure: {
                            kind: 'transport',
                            code: 'unreadable',
                            message: 'The edit stored a dataset with no id.',
                        },
                    });

                    return;
                }

                await answerPart(index, datasetRequest(stored.id), started);
            })().catch((error: unknown) => {
                if (!isAbort(error)) {
                    send({ type: 'partFailed', index, failure: failureOf(error) });
                }
            });
        },
        [beginPart, answerPart],
    );

    const askPart = useCallback(
        (index: number, request: AnswerRequest) => {
            const started = beginPart(index);

            started.send({ type: 'partAsk', index, request });
            answerPart(index, request, started).catch((error: unknown) => {
                if (!isAbort(error)) {
                    started.send({ type: 'partFailed', index, failure: failureOf(error) });
                }
            });
        },
        [beginPart, answerPart],
    );

    const preview = useCallback(
        (dataset: SpecId) => {
            if (previewed.current.has(dataset)) {
                return;
            }

            const op = runOp.current;
            const runSignal = runController.current?.signal;
            const send = sender(op);

            previewed.current.add(dataset);
            send({ type: 'previewStart', dataset });

            // Each phase has its own deadline; every one ends with the run.
            const within = (ms: number) => {
                const limit = AbortSignal.timeout(ms);

                return runSignal ? AbortSignal.any([runSignal, limit]) : limit;
            };

            (async () => {
                let job = previewJobs.current.get(dataset) ?? null;
                let version: string | null = null;
                let rowsOf = dataset;
                let wait = 0;

                if (job === null) {
                    try {
                        const requested = await requestPreviewVersion(dataset, {
                            signal: within(PREVIEW_DEADLINE_MS),
                        });

                        version = requested.id;
                        rowsOf = requested.dataset.id;
                    } catch (error) {
                        if (!(error instanceof PreviewPendingError) || error.job === null) {
                            throw error;
                        }

                        job = error.job;
                        wait = error.retryAfterMs;
                        previewJobs.current.set(dataset, job);
                    }
                }

                if (job !== null && version === null) {
                    const signal = within(PREVIEW_JOB_DEADLINE_MS);

                    while (version === null) {
                        await pause(wait, signal);

                        const read = await readPreviewJob(job, { signal });

                        if (read.state === 'succeeded') {
                            version = read.version;
                            rowsOf = read.dataset ?? rowsOf;
                        } else {
                            wait = read.retryAfterMs;
                        }
                    }
                }

                previewJobs.current.delete(dataset);

                const rows = await readRows(rowsOf, version!, {
                    signal: within(PREVIEW_DEADLINE_MS),
                });

                send({
                    type: 'previewReady',
                    dataset,
                    version: version!,
                    versionDataset: rowsOf,
                    rows,
                });
            })().catch((error: unknown) => {
                // A read from a run already replaced leaves the current
                // run's previews alone.
                if (runOp.current !== op) {
                    return;
                }

                // A job that failed is built again by the next ask; one
                // still pending is read again.
                if (error instanceof DatasetsRequestError) {
                    previewJobs.current.delete(dataset);
                }

                // The reader can ask again after a failed or aborted read.
                previewed.current.delete(dataset);
                send(
                    isAbort(error)
                        ? { type: 'previewCleared', dataset }
                        : { type: 'previewFailed', dataset, failure: failureOf(error) },
                );
            });
        },
        [sender],
    );

    const options = useCallback(
        (
            datasetId: SpecId,
            axis: string,
            pageToken?: string,
            currency?: string,
        ): Promise<OptionsRead> => {
            const key = JSON.stringify([datasetId, axis, currency ?? null, pageToken ?? null]);
            const cached = optionPages.get(key);

            if (cached) {
                return cached;
            }

            // A read of another page of the list takes the place of one
            // still open.
            const list = JSON.stringify([datasetId, axis, currency ?? null]);
            const open = optionReads.current.get(list);

            open?.controller.abort();

            const controller = new AbortController();
            const read = readOptionsPage(datasetId, axis, pageToken, {
                currency,
                signal: controller.signal,
            });

            optionReads.current.set(list, { key, controller });
            optionPages.set(key, read);

            const settled = () => {
                if (optionReads.current.get(list)?.controller === controller) {
                    optionReads.current.delete(list);
                }
            };

            // A failed or aborted read, or a partial page, is asked again
            // next time. A refusal that stands is kept.
            read.then(
                ({ complete }) => {
                    settled();
                    if (!complete) optionPages.delete(key);
                },
                (error: unknown) => {
                    settled();
                    if (!isFinal(failureOf(error))) optionPages.delete(key);
                },
            );

            return read;
        },
        [optionPages],
    );

    const reset = useCallback(() => {
        runController.current?.abort();

        for (const { controller } of partOps.current.values()) {
            controller.abort();
        }

        partOps.current.clear();
        previewed.current = new Set();
        previewJobs.current = new Map();
        stopOptionReads();
        setOptionPages(new Map());
        runController.current = null;
        runOp.current += 1;
        setState(IDLE_RUN);
    }, [stopOptionReads]);

    return {
        ...state,
        parts: shownParts(state),
        move: routeMoveV2(state.route, { guestOutOfPrompts }),
        run,
        ask,
        askPart,
        dataset,
        edit,
        options,
        preview,
        reset,
    };
};
