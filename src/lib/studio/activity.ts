/**
 * The Activity record: one entry per turn with the steps its `activity.step` frames left.
 * Each entry numbers its events in arrival order, so the Activity view can tell what came after
 * what without comparing clock times, which a buffered stream delivers all at once.
 */

import type { ActivityStepFrame } from './wire';

export type StepState = ActivityStepFrame['status'];

export type ActivityTool = {
    id: string;
    name: string;
    args: unknown;
    summary?: string;
    startedAt: number;
    durationMs?: number;
    widgetId?: string;
    planStepId?: string;
    planVersionId?: string;
    state: StepState;
    // Places in the turn's arrival order of its start and first settle. Older saves lack them.
    startOrder?: number;
    settleOrder?: number;
};

export type ActivityEntry = {
    turn: number;
    prompt: string;
    startedAt: number;
    endedAt?: number;
    // When the user approved the turn's plan. Older saves lack it.
    approvedAt?: number;
    approvedOrder?: number;
    // Set when the turn ended in an error, a broken stream or a refusal before its reply had any
    // text or it made a card. Older saves lack it.
    failed?: true;
    tools: ActivityTool[];
};

// Older saves have no `state` on a step and may have a `thoughts` string or a `statusLine` flag,
// which restoring drops.
export type SavedActivityEntry = Omit<ActivityEntry, 'tools'> & {
    tools: (Omit<ActivityTool, 'state'> & { state?: StepState })[];
};

const isOpen = (state: StepState) => state === 'pending' || state === 'running';

const nextOrder = (entry: ActivityEntry): number =>
    1 +
    Math.max(
        entry.approvedOrder ?? 0,
        ...entry.tools.map((tool) => Math.max(tool.startOrder ?? 0, tool.settleOrder ?? 0)),
    );

export const recordStep = (
    entry: ActivityEntry,
    frame: Omit<ActivityStepFrame, 'event' | 'seq'>,
    now: number,
): ActivityEntry => {
    const order = nextOrder(entry);
    const settled = !isOpen(frame.status);
    const existing = entry.tools.find((tool) => tool.id === frame.step_id);
    const patch = {
        summary: frame.detail ?? undefined,
        durationMs: frame.duration_ms ?? undefined,
        widgetId: frame.produced?.component_id,
        state: frame.status,
        ...(typeof frame.plan_step_id === 'string' && frame.plan_step_id
            ? { planStepId: frame.plan_step_id }
            : {}),
        ...(typeof frame.plan_version_id === 'string' && frame.plan_version_id
            ? { planVersionId: frame.plan_version_id }
            : {}),
    };

    if (!existing) {
        const tool: ActivityTool = {
            id: frame.step_id,
            name: frame.label,
            args: frame.tool ?? undefined,
            startedAt: now,
            ...patch,
            startOrder: order,
            ...(settled && { settleOrder: order }),
        };

        return { ...entry, tools: [...entry.tools, tool] };
    }

    return {
        ...entry,
        tools: entry.tools.map((tool) =>
            tool === existing
                ? {
                      ...tool,
                      ...patch,
                      ...(settled && { settleOrder: tool.settleOrder ?? order }),
                  }
                : tool,
        ),
    };
};

export const recordApproval = (entry: ActivityEntry, now: number): ActivityEntry => ({
    ...entry,
    approvedAt: now,
    approvedOrder: nextOrder(entry),
});

/** No restored step can still be live, so one saved pending or running becomes skipped, and one
 *  saved without a state becomes complete. */
export const restoreActivity = (saved: SavedActivityEntry[] | undefined): ActivityEntry[] =>
    (saved ?? []).map(
        ({ turn, prompt, startedAt, endedAt, approvedAt, approvedOrder, failed, tools }) => ({
            turn,
            prompt,
            startedAt,
            endedAt,
            approvedAt,
            approvedOrder,
            failed,
            tools: tools.map(
                ({
                    id,
                    name,
                    args,
                    summary,
                    startedAt,
                    durationMs,
                    widgetId,
                    planStepId,
                    planVersionId,
                    state,
                    startOrder,
                    settleOrder,
                }) => ({
                    id,
                    name,
                    args,
                    summary,
                    startedAt,
                    durationMs,
                    widgetId,
                    planStepId,
                    planVersionId,
                    state: state === undefined ? 'complete' : isOpen(state) ? 'skipped' : state,
                    startOrder,
                    settleOrder,
                }),
            ),
        }),
    );

/** `open` is the state the steps still pending or running take, since no further frame will settle
 *  them: `skipped` when the user stopped the turn, `failed` when the stream failed. The turn is
 *  marked failed only when it failed with neither reply text (`answered`) nor a card. */
export const endTurnActivity = (
    activity: ActivityEntry[],
    turn: number,
    open?: 'skipped' | 'failed',
    answered = true,
): ActivityEntry[] =>
    activity.map((entry) =>
        entry.turn === turn
            ? {
                  ...entry,
                  endedAt: Date.now(),
                  ...(open === 'failed' &&
                      !answered &&
                      !entry.tools.some((tool) => tool.widgetId) && { failed: true as const }),
                  tools: open
                      ? entry.tools.map((tool) =>
                            isOpen(tool.state) ? { ...tool, state: open } : tool,
                        )
                      : entry.tools,
              }
            : entry,
    );
