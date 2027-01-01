import type { ActivityStepFrame } from './wire';

export type ChatLine = { label: string; detail: string | null };

export const IDLE = 'idle';

export type StepLineUpdate = ChatLine | typeof IDLE | null;

export const WORKING = 'Working';

export const OPENING = 'Resolving the question';

// A step that ends often hands over to the next within about 10 ms, and the line keeps its label
// across that gap.
export const WORKING_GRACE_MS = 300;

// Silence (no frame, no keep-alive) this long marks an open stream stalled.
export const STALL_MS = 20_000;

export const PREAMBLE_CAP = 120;

/** Follows one stream's `activity.step` frames and returns the line each leaves, or null when the
 *  frame leaves it unchanged. The line shows the most recently opened step still running, by each
 *  step's first frame. When none is left it returns {@link IDLE}, and the caller decides how long
 *  to keep the old label. */
export const createStepLine = () => {
    const opened = new Map<string, number>();
    const running = new Map<string, ChatLine>();

    return (
        frame: Pick<ActivityStepFrame, 'step_id' | 'label' | 'status' | 'detail'>,
    ): StepLineUpdate => {
        if (!opened.has(frame.step_id)) {
            opened.set(frame.step_id, opened.size);
        }

        if (frame.status === 'pending') {
            return null;
        }

        if (frame.status === 'running') {
            const open = running.get(frame.step_id);

            running.set(
                frame.step_id,
                open
                    ? { ...open, detail: frame.detail ?? open.detail }
                    : { label: frame.label, detail: frame.detail ?? null },
            );
        } else {
            running.delete(frame.step_id);
        }

        let latest: { order: number; line: ChatLine } | null = null;

        for (const [id, line] of running) {
            const order = opened.get(id) ?? 0;

            if (!latest || order > latest.order) {
                latest = { order, line };
            }
        }

        return latest?.line ?? IDLE;
    };
};

/** `onWorking` fires once {@link WORKING_GRACE_MS} passes after `idle()`. A second `idle()` leaves
 *  the clock alone. Call `cancel()` when a step starts running, a line replaces the label, or the
 *  stream ends. */
export const createWorkingGrace = (onWorking: () => void, ms = WORKING_GRACE_MS) => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cancel = () => {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    };

    return {
        idle: () => {
            if (timer !== null) {
                return;
            }

            timer = setTimeout(() => {
                timer = null;
                onWorking();
            }, ms);
        },
        cancel,
    };
};

export const preambleLine = (text: string): string => {
    const flat = text.replace(/\s+/g, ' ').trim();
    const first = flat.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? flat;

    if (first.length <= PREAMBLE_CAP) {
        return first;
    }

    const cut = first.slice(0, PREAMBLE_CAP - 1);
    const space = cut.lastIndexOf(' ');

    return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, '')}…`;
};

/** Exactly one trailing ellipsis, whatever dots the label ends in. A backward scan costs one pass
 *  over a long run of dots, where a regex would backtrack. */
export const withEllipsis = (label: string): string => {
    let end = label.length;

    while (end > 0 && (label[end - 1] === '.' || label[end - 1] === '…')) {
        end--;
    }

    return `${label.slice(0, end)}…`;
};

/** Watches one open stream for silence. `beat()` marks a frame or a keep-alive, and `stop()` ends
 *  the watch for good. `onChange` hears true after {@link STALL_MS} of silence, and false on the
 *  next beat or on stop. */
export const createStallWatch = (onChange: (stalled: boolean) => void, ms = STALL_MS) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stalled = false;
    let stopped = false;

    const flip = (next: boolean) => {
        if (stalled !== next) {
            stalled = next;
            onChange(next);
        }
    };

    const clear = () => {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    };

    return {
        beat: () => {
            if (stopped) {
                return;
            }

            clear();
            flip(false);
            timer = setTimeout(() => {
                timer = null;
                flip(true);
            }, ms);
        },
        stop: () => {
            stopped = true;
            clear();
            flip(false);
        },
    };
};

export const STOPPED_NOTE = '_Stopped._';

export const stoppedReply = (preamble: string): string => preamble.trim() || STOPPED_NOTE;

export const BUSY_LINE = 'Waiting for the conversation to be free';

/** The line across a wait for the conversation to be free. `seconds` is null when the wait ends.
 *  `held` is the turn's own line, kept when a wait begins and given back when it ends, so the
 *  caller passes back the `held` each call returns. Calling it twice with the same arguments gives
 *  the same answer, as a state updater must. */
export const busyWaitLine = (
    current: ChatLine | null,
    held: ChatLine | null,
    seconds: number | null,
): { line: ChatLine | null; held: ChatLine | null } => {
    const waiting = current?.label === BUSY_LINE;

    if (seconds !== null) {
        return { line: { label: BUSY_LINE, detail: null }, held: waiting ? held : current };
    }

    return { line: waiting ? held : current, held };
};
