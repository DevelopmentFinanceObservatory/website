/**
 * eval-candidates.json and eval-additions.json, with labelled.json (./fit.ts), are the dev set the
 * thresholds are fitted on. holdout-candidates.json is the held-out set, which no fit reads. `node
 * scripts/fit-evergreen.mjs` sends every artifact as the publish route does and records the
 * answers.
 */

import {
    type Candidate,
    T_HIGH,
    T_KIND,
    type Thresholds,
    candidatesOf,
    decide,
    evergreenRequest,
    overBudget,
    requestDigest,
} from '../../evergreenRule.ts';
import { readArtifactText } from '../../publish.ts';

import { type RecordedRequest, type Label, readRequests } from './fit.ts';

export type EvalArtifact = {
    id: string;
    title: string;
    description: string;
    contentTitle: string | null;
    content: string | null;
};

export type EvalSentence = {
    pointer: string;
    start: number;
    end: number;
    text: string;
    label: Label;
};

export type EvalLabelled = { id: string; sentences: EvalSentence[] };

export type EvalRecorded = {
    model: string;
    artifacts: { id: string; requests: RecordedRequest[] }[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const fail = (file: string, index: number, shape: string): never => {
    throw new Error(`${file} entry ${index} is not ${shape}.`);
};

export const readEvalArtifacts = (raw: unknown): EvalArtifact[] =>
    (Array.isArray(raw) ? raw : fail('eval-candidates.json', -1, 'a list')).map(
        (entry: unknown, index) => {
            const shape = '{ id, title, description, contentTitle, content }';
            const text = (value: unknown) => value === null || typeof value === 'string';

            if (
                !isRecord(entry) ||
                typeof entry.id !== 'string' ||
                typeof entry.title !== 'string' ||
                typeof entry.description !== 'string' ||
                !text(entry.contentTitle) ||
                !text(entry.content)
            ) {
                return fail('eval-candidates.json', index, shape);
            }

            return {
                id: entry.id,
                title: entry.title,
                description: entry.description,
                contentTitle: (entry.contentTitle as string | null) ?? null,
                content: (entry.content as string | null) ?? null,
            };
        },
    );

export const readEvalLabelled = (raw: unknown): EvalLabelled[] =>
    (Array.isArray(raw) ? raw : fail('eval-labelled.json', -1, 'a list')).map(
        (entry: unknown, index) => {
            const shape = '{ id, sentences: [{ pointer, start, end, text, label }] }';

            if (
                !isRecord(entry) ||
                typeof entry.id !== 'string' ||
                !Array.isArray(entry.sentences)
            ) {
                return fail('eval-labelled.json', index, shape);
            }

            return {
                id: entry.id,
                sentences: entry.sentences.map((sentence: unknown) => {
                    if (
                        !isRecord(sentence) ||
                        typeof sentence.pointer !== 'string' ||
                        typeof sentence.start !== 'number' ||
                        typeof sentence.end !== 'number' ||
                        typeof sentence.text !== 'string' ||
                        (sentence.label !== 'evergreen' && sentence.label !== 'not_evergreen')
                    ) {
                        return fail('eval-labelled.json', index, shape);
                    }

                    return {
                        pointer: sentence.pointer,
                        start: sentence.start,
                        end: sentence.end,
                        text: sentence.text,
                        label: sentence.label,
                    };
                }),
            };
        },
    );

export const readEvalRecorded = (raw: unknown): EvalRecorded => {
    const shape = '{ model, artifacts: [{ id, requests: [{ digest, answers }] }] }';

    if (!isRecord(raw) || typeof raw.model !== 'string' || !Array.isArray(raw.artifacts)) {
        return fail('eval-recorded.json', -1, shape);
    }

    return {
        model: raw.model,
        artifacts: raw.artifacts.map((artifact: unknown, index) =>
            isRecord(artifact) && typeof artifact.id === 'string'
                ? {
                      id: artifact.id,
                      requests: readRequests(
                          artifact.requests,
                          `eval-recorded.json ${artifact.id}`,
                      ),
                  }
                : fail('eval-recorded.json', index, shape),
        ),
    };
};

/**
 * The text is narrowed by `readArtifactText`, as the route narrows it. Throws when the artifact is
 * not valid publish text or runs past `MAX_CANDIDATES`, since the route would send nothing for it.
 */
export const evalRequests = (artifact: EvalArtifact) => {
    const read = readArtifactText({ ...artifact, topics: [] });

    if (!read.ok) {
        throw new Error(`${artifact.id}: ${read.pointer} ${read.detail}`);
    }

    const candidates = candidatesOf(read.value);

    if (overBudget(candidates)) {
        throw new Error(`${artifact.id}: too many sentences to check.`);
    }

    return candidates.map((candidate: Candidate) => {
        const request = evergreenRequest(candidate);

        return { candidate, request, digest: requestDigest(request) };
    });
};

export const evalSentences = (artifact: EvalArtifact): Omit<EvalSentence, 'label'>[] =>
    evalRequests(artifact).map(({ candidate }) => ({
        pointer: `/${candidate.field}`,
        start: candidate.start,
        end: candidate.end,
        text: candidate.text,
    }));

export type EvalReplay = {
    /** As `id pointer start`. */
    falseBlocks: string[];
    misses: string[];
    unanswered: string[];
};

const key = (id: string, at: { pointer: string; start: number }) =>
    `${id} ${at.pointer} ${at.start}`;

export const evalReplay = (
    artifacts: readonly EvalArtifact[],
    labelled: readonly EvalLabelled[],
    recorded: EvalRecorded,
    thresholds: Thresholds = { stale: T_HIGH, kind: T_KIND },
): EvalReplay => {
    const result: EvalReplay = { falseBlocks: [], misses: [], unanswered: [] };

    for (const artifact of artifacts) {
        const sentences = labelled.find((each) => each.id === artifact.id)?.sentences ?? [];
        const sent = recorded.artifacts.find((each) => each.id === artifact.id)?.requests ?? [];
        const refused = new Set<string>();

        for (const [index, { candidate }] of evalRequests(artifact).entries()) {
            const decision = decide(candidate, sent[index]?.answers ?? {}, thresholds);

            if (decision.outcome === 'unanswered' && !result.unanswered.includes(artifact.id)) {
                result.unanswered.push(artifact.id);
            } else if (decision.outcome === 'refused') {
                refused.add(key(artifact.id, decision.refusal));
            }
        }

        for (const sentence of sentences) {
            const blocked = refused.has(key(artifact.id, sentence));

            if (blocked && sentence.label === 'evergreen') {
                result.falseBlocks.push(key(artifact.id, sentence));
            }

            if (!blocked && sentence.label === 'not_evergreen') {
                result.misses.push(key(artifact.id, sentence));
            }
        }
    }

    return result;
};
