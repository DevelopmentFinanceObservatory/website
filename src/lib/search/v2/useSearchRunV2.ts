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
 *   does the same for the dataset it stored. A second action on an index
 *   aborts the first.
 * - `options(dataset, role, pageToken?)` reads a page of a role's options
 *   (route 7), once per dataset, role and page for the life of the hook,
 *   only when asked.
 * - `move` is what the page does with the Studio route (routeMoveV2): it
 *   holds from `interpretation` on, before any part.
 *
 * After the answer, and after an action's part, each definite part's dataset
 * gets one version request (route 8, versionRequest.ts) and the first page
 * of that version's rows (route 11), into `previews` by dataset id. The
 * part's own `preview` object shows before them.
 *
 * A stream that stalls or is cut fails the run (stream.ts's
 * AnswerStreamError), as does a problem.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { SEARCH_BASE } from '../searchClient.ts';
import { requestVersionFacts } from '../versionRequest.ts';

import { DatasetsRequestError, postEdit, readOptions, readRows } from './datasets.ts';
import {
    datasetRequest,
    definiteDatasets,
    IDLE_RUN,
    questionRequest,
    type RunEvent,
    type RunFailure,
    runReducer,
    shownParts,
    routeMoveV2,
} from './run.ts';
import { AnswerStreamError, resolveStreamV2 } from './stream.ts';
import type { AnswerRequest, Edit, OptionPage, Part, SpecId } from './types.ts';

const isAbort = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError';

/** `error` as a RunFailure: the problem when the API sent one. */
export const failureOf = (error: unknown): RunFailure => {
    if (error instanceof AnswerStreamError) {
        return { kind: 'transport', code: error.code, message: error.message };
    }

    if (error instanceof DatasetsRequestError && error.problem) {
        return { kind: 'problem', problem: error.problem, status: error.status };
    }

    return {
        kind: 'transport',
        code: 'network',
        message: error instanceof Error ? error.message : String(error),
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
    const optionPages = useRef(new Map<string, Promise<OptionPage>>());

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

    const readPreviews = useCallback(
        (op: number, signal: AbortSignal, parts: readonly Part[]) => {
            const send = sender(op);

            for (const dataset of definiteDatasets(parts)) {
                if (previewed.current.has(dataset)) {
                    continue;
                }

                previewed.current.add(dataset);
                send({ type: 'previewStart', dataset });

                requestVersionFacts(dataset, { base: SEARCH_BASE, signal })
                    .then(async (facts) => {
                        const rows = await readRows(facts.dataset ?? dataset, facts.id, {
                            signal,
                        });

                        send({ type: 'previewReady', dataset, version: facts.id, rows });
                    })
                    .catch((error: unknown) => {
                        if (!isAbort(error)) {
                            send({ type: 'previewFailed', dataset, failure: failureOf(error) });
                        }
                    });
            }
        },
        [sender],
    );

    const startRun = useCallback(
        (request: AnswerRequest) => {
            runController.current?.abort();

            for (const { controller } of partOps.current.values()) {
                controller.abort();
            }

            partOps.current.clear();
            previewed.current = new Set();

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
                .then((outcome) => {
                    send({ type: 'outcome', outcome });

                    if (outcome.kind === 'answer') {
                        readPreviews(op, controller.signal, outcome.answer.parts);
                    }
                })
                .catch((error: unknown) => {
                    if (!isAbort(error)) {
                        send({ type: 'failed', failure: failureOf(error) });
                    }
                });
        },
        [sender, readPreviews],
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
            dataset: SpecId,
            { op, signal, send }: ReturnType<typeof beginPart>,
        ) => {
            const outcome = await resolveStreamV2(datasetRequest(dataset), { signal });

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
                        message: `The answer for ${dataset} has no part.`,
                    },
                });

                return;
            }

            send({ type: 'partAnswered', index, part });
            readPreviews(op, signal, [part]);
        },
        [readPreviews],
    );

    const dataset = useCallback(
        (index: number, id: SpecId) => {
            const started = beginPart(index);

            started.send({ type: 'partDataset', index, dataset: id });
            answerPart(index, id, started).catch((error: unknown) => {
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

                await answerPart(index, stored.id, started);
            })().catch((error: unknown) => {
                if (!isAbort(error)) {
                    send({ type: 'partFailed', index, failure: failureOf(error) });
                }
            });
        },
        [beginPart, answerPart],
    );

    const options = useCallback(
        (datasetId: SpecId, role: string, pageToken?: string): Promise<OptionPage> => {
            const key = JSON.stringify([datasetId, role, pageToken ?? null]);
            const cached = optionPages.current.get(key);

            if (cached) {
                return cached;
            }

            const page = readOptions(datasetId, role, pageToken);

            optionPages.current.set(key, page);
            // A failed read is asked again next time.
            page.catch(() => optionPages.current.delete(key));

            return page;
        },
        [],
    );

    const reset = useCallback(() => {
        runController.current?.abort();

        for (const { controller } of partOps.current.values()) {
            controller.abort();
        }

        partOps.current.clear();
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
        dataset,
        edit,
        options,
        reset,
    };
};
