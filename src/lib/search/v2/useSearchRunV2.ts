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
 *   when asked. A page route 7 answers `no-store`, cut short by a read that
 *   did not finish, is read again next time, and a new run or a reset reads
 *   every page afresh. Each run's `options` is a new function, so a picker
 *   keyed on it (useOptionPicker) starts over with the run.
 * - `preview(dataset)` reads the first page of a dataset's rows into
 *   `previews`, only when asked: route 8 for the stored version, waiting
 *   PREVIEW_WAIT_SECONDS and following no build job, then route 11, all
 *   within PREVIEW_DEADLINE_MS. One read per dataset in a run; a failed
 *   read can be asked again.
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
    postEdit,
    PreviewPendingError,
    readOptionsPage,
    readRows,
    requestPreviewVersion,
} from './datasets.ts';
import {
    datasetRequest,
    IDLE_RUN,
    questionRequest,
    type RunEvent,
    type RunFailure,
    runReducer,
    shownParts,
    routeMoveV2,
} from './run.ts';
import { AnswerStreamError, resolveStreamV2 } from './stream.ts';
import type { Action, AnswerRequest, Edit, OptionPage, SpecId } from './types.ts';

/** The longest a preview's version request and rows read take together. */
export const PREVIEW_DEADLINE_MS = 10_000;

const isAbort = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError';

/** What a request asks, for a message: its base dataset, or its words. */
const askKeyOf = (request: AnswerRequest): string =>
    'base' in request
        ? request.base
        : 'question' in request
          ? request.question
          : request.parts.map((part) => part.text).join('; ');

const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** A refusal on the version path (versionRequest.ts's VersionPathError):
 *  an Error with the HTTP status and the problem's code. */
const isStatusError = (error: unknown): error is Error & { status: number; code: unknown } =>
    error instanceof Error && 'status' in error && typeof error.status === 'number';

/** The action a problem carrying only a status and code asks of the reader. */
const actionOfStatus = (status: number): Action =>
    status === 408 || status === 429 || status >= 500 ? 'retry' : 'stop';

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
        const { status, code } = error;

        return typeof code === 'string' && code
            ? {
                  kind: 'problem',
                  problem: { code, action: actionOfStatus(status), status, detail: error.message },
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
    // Route 7's pages read in this run; a new run or a reset starts empty.
    const [optionPages, setOptionPages] = useState(() => new Map<string, Promise<OptionPage>>());

    useEffect(
        () => () => {
            runController.current?.abort();

            for (const { controller } of partOps.current.values()) {
                controller.abort();
            }
        },
        [],
    );

    const sender = useCallback((op: number) => {
        return (event: RunEvent) => {
            if (runOp.current === op) {
                setState((prev) => runReducer(prev, event));
            }
        };
    }, []);

    const startRun = useCallback(
        (request: AnswerRequest) => {
            runController.current?.abort();

            for (const { controller } of partOps.current.values()) {
                controller.abort();
            }

            partOps.current.clear();
            previewed.current = new Set();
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
        [sender],
    );

    const run = useCallback(
        (question: string, { studioRouting = false }: { studioRouting?: boolean } = {}) =>
            startRun(questionRequest(question, { studioRouting })),
        [startRun],
    );

    const ask = useCallback((request: AnswerRequest) => startRun(request), [startRun]);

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
            const deadline = AbortSignal.timeout(PREVIEW_DEADLINE_MS);
            const signal = runSignal ? AbortSignal.any([runSignal, deadline]) : deadline;
            const send = sender(op);

            previewed.current.add(dataset);
            send({ type: 'previewStart', dataset });

            (async () => {
                const version = await requestPreviewVersion(dataset, { signal });
                const rows = await readRows(version.dataset ?? dataset, version.id, { signal });

                send({ type: 'previewReady', dataset, version: version.id, rows });
            })().catch((error: unknown) => {
                // A read from a run already replaced leaves the current
                // run's previews alone.
                if (runOp.current !== op) {
                    return;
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
            role: string,
            pageToken?: string,
            currency?: string,
        ): Promise<OptionPage> => {
            const key = JSON.stringify([datasetId, role, currency ?? null, pageToken ?? null]);
            const cached = optionPages.get(key);

            if (cached) {
                return cached;
            }

            const read = readOptionsPage(datasetId, role, pageToken, { currency });
            const page = read.then(({ page }) => page);

            optionPages.set(key, page);
            // A failed read, or a page cut short (no-store), is asked again
            // next time.
            read.then(
                ({ complete }) => {
                    if (!complete) optionPages.delete(key);
                },
                () => optionPages.delete(key),
            );

            return page;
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
        setOptionPages(new Map());
        runController.current = null;
        runOp.current += 1;
        setState(IDLE_RUN);
    }, []);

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
