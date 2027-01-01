/**
 * Adds the harness's placeholders for coming cards to a recorded stream, since no recording has
 * them (src/lib/studio/comingCards.ts has the rules). The drawing call's `complete` line moves to
 * just after its last card, since the harness closes the line once its cards are drawn. The `seq`
 * values stay in rising order.
 */
import type { Frame, Scenario } from './scenario.ts';

type Created = Frame & {
    component_id: string;
    type: string;
    payload: { component: { title: { text: string } } };
    created_from: Record<string, unknown>;
};

const isRunning = (frame: Frame, tool?: string) =>
    frame.event === 'activity.step' &&
    frame.status === 'running' &&
    (tool === undefined || frame.tool === tool);

export const withComingFrames = (source: readonly Frame[]): Frame[] => {
    const frames = structuredClone(source) as Frame[];
    for (const call of frames.filter((frame) => isRunning(frame, 'make_charts'))) {
        const at = frames.indexOf(call);
        const lines = new Set<unknown>();

        for (const frame of frames.slice(at + 1)) {
            if (!isRunning(frame)) continue;
            if (frame.tool !== 'write_component') break;

            lines.add(frame.step_id);
        }

        const cards = frames.filter(
            (frame): frame is Created =>
                frame.event === 'component.created' &&
                lines.has((frame as Created).created_from.step_id),
        );

        if (cards.length === 0) continue;

        call.coming = cards.map((card, index) => ({
            placeholder_id: `${String(call.step_id)}.${index}`,
            type: card.type,
            title: card.payload.component.title.text,
        }));
        cards.forEach((card, index) => {
            card.created_from = {
                ...card.created_from,
                placeholder_id: `${String(call.step_id)}.${index}`,
            };
        });

        const closed = frames.findIndex(
            (frame) =>
                frame.event === 'activity.step' &&
                frame.step_id === call.step_id &&
                frame.status === 'complete',
        );

        if (closed >= 0) {
            const [line] = frames.splice(closed, 1);

            frames.splice(frames.indexOf(cards.at(-1)!) + 1, 0, line!);
        }
    }

    const seqs = frames
        .map((frame) => frame.seq)
        .filter((seq): seq is number => typeof seq === 'number')
        .toSorted((a, b) => a - b);

    frames.forEach((frame) => {
        if (typeof frame.seq === 'number') frame.seq = seqs.shift();
    });

    return frames;
};

export const withComing = (scenario: Scenario): Scenario => ({
    ...scenario,
    name: `${scenario.name}-coming`,
    turns: scenario.turns.map((turn) => ({
        ...turn,
        segments: turn.segments.map((segment) => ({
            ...segment,
            frames: withComingFrames(segment.frames),
        })),
    })),
});

export type Expected = 'line_chart' | 'bar_chart' | 'stat_card' | 'table';

export const withExpected = (
    scenario: Scenario,
    types: readonly Expected[],
    opensOn?: string | readonly string[] | null,
): Scenario => {
    const played = structuredClone(scenario);
    const segment = played.turns.at(-1)!.segments[0]!;
    let seq = (segment.frames.find((frame) => typeof frame.seq === 'number')?.seq as number) ?? 0;

    if (opensOn === null) {
        segment.frames = segment.frames.filter((frame) => frame.event !== 'activity.step');
    } else if (opensOn) {
        const ahead = [opensOn].flat();
        const tool = ahead.pop();
        const at = segment.frames.findIndex((frame) => isRunning(frame) && frame.tool);
        const first = segment.frames[at]!;
        const beside = (status: string): Frame[] =>
            ahead.map((name, index) => ({
                event: 'activity.step',
                step_id: `s0.${index}`,
                label: name,
                status,
                tool: name,
            }));

        for (const frame of segment.frames) {
            if (frame.event === 'activity.step' && frame.step_id === first.step_id) {
                frame.tool = tool;
            }
        }

        segment.frames.splice(at, 1, ...beside('running'), first, ...beside('complete'));
    }

    const line = { event: 'activity.step', step_id: 's0', label: 'Reading your question' };
    const opening: Frame[] = [
        { ...line, status: 'running' },
        { ...line, status: 'running', expected_cards: types.map((type) => ({ type })) },
        { ...line, status: 'complete' },
    ];

    segment.frames.unshift(...opening);

    for (const frame of segment.frames) {
        frame.seq = seq++;
    }

    return { ...played, name: `${scenario.name}-expected` };
};
