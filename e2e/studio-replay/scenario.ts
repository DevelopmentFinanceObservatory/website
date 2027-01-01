/**
 * Each turn's stream is in segments: the first answers POST /api/studio/turn, and each later one
 * the POST /api/studio/interrupt the reader sends at the pause before it. `act` is how the reader
 * answers that pause, and `expect` the members that request must have.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

export type Frame = { event: string; [member: string]: unknown };

export type Act = { kind: 'approve' } | { kind: 'answer'; picks: Record<string, string> };

export type Segment = { act?: Act; expect?: Record<string, unknown>; frames: Frame[] };

export type Turn = { question: string; segments: Segment[] };

export type Scenario = { name: string; description: string; turns: Turn[] };

export type Block = { component_id: string };

export type Manifest = { revision: number; blocks: Block[]; [member: string]: unknown };

const FIXTURES = path.join(import.meta.dirname, 'fixtures');

export const SCENARIOS = ['words', 'chart', 'five', 'plan', 'clarify', 'error', 'eight'] as const;

export const loadScenario = (name: string): Scenario =>
    JSON.parse(readFileSync(path.join(FIXTURES, `${name}.json`), 'utf8')) as Scenario;

export const manifestAfter = (frames: Frame[], before: Manifest | null): Manifest | null => {
    let manifest = before;

    for (const frame of frames) {
        if (frame.event === 'composition.updated') {
            manifest = frame.manifest as Manifest;
        } else if (frame.event === 'done' && frame.composition) {
            manifest = frame.composition as Manifest;
        }
    }

    return manifest;
};

export const pauseWords = (segment: Segment): string | null => {
    const last = segment.frames.at(-1);

    if (last?.event === 'plan.proposed') {
        return String(last.title);
    }

    if (last?.event === 'elicitation.request') {
        const questions = last.questions as { question: string }[] | undefined;

        return questions?.[0]?.question ?? null;
    }

    return null;
};

/** As many cards as the last canvas has, and the start of the last reply or error. */
export const endState = (scenario: Scenario): { cards: number; words: string | null } => {
    let manifest: Manifest | null = null;

    for (const turn of scenario.turns) {
        manifest = manifestAfter(
            turn.segments.flatMap((segment) => segment.frames),
            manifest,
        );
    }

    const last = scenario.turns.at(-1)!.segments.flatMap((segment) => segment.frames);
    const reply = last.findLast((frame) => frame.event === 'message.complete')?.text;
    const error = last.findLast((frame) => frame.event === 'error')?.error as
        { detail?: string } | undefined;
    const words = typeof reply === 'string' ? reply : (error?.detail ?? null);

    return { cards: manifest?.blocks.length ?? 0, words: words ? opening(words) : null };
};

const opening = (text: string): string => {
    const plain = text.split(/[*_`#[\]\n]/)[0]!.trim();
    const words = plain.split(/\s+/).slice(0, 6).join(' ');

    return words;
};
