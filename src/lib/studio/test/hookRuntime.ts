/**
 * The hooks `useChat`, the canvas hooks, `useLiveCards` and
 * `useDatasetDownload` call (useState, useRef, useMemo, useCallback,
 * useEffect, useLayoutEffect, useEffectEvent, useSyncExternalStore), run
 * outside React so node --test can drive a hook. A test bundles the hook with
 * `react` aliased to this
 * module (loadUseChat). `renderHook` renders once, and renders again on
 * `rerender` and on the microtask after each state change (or, with
 * `rendersLater`, on a later task, as React's scheduler does in a browser, so
 * work done in the same task as the state change sees no render), running the
 * effects whose dependencies changed after each render, in the order they
 * were declared. Each slot holds what its hook stored there, so reading it
 * back casts to that hook's type.
 */

type Deps = readonly unknown[] | undefined;
type Effect = { deps: Deps; cleanup?: () => void };
type Instance = {
    slots: unknown[];
    at: number;
    effects: (() => void)[];
    scheduled: boolean;
    unmounted: boolean;
    later: boolean;
    render: () => void;
};

let current: Instance | null = null;

const instance = (): Instance => {
    if (!current) {
        throw new Error('hookRuntime: a hook ran outside renderHook');
    }

    return current;
};

const changed = (prev: Deps, next: Deps): boolean =>
    prev === undefined ||
    next === undefined ||
    prev.length !== next.length ||
    prev.some((value, at) => !Object.is(value, next[at]));

const schedule = (owner: Instance) => {
    if (owner.scheduled || owner.unmounted) {
        return;
    }

    owner.scheduled = true;

    const run = () => {
        owner.scheduled = false;

        if (!owner.unmounted) {
            owner.render();
        }
    };

    if (owner.later) {
        setImmediate(run);
    } else {
        queueMicrotask(run);
    }
};

export const useState = <T>(init: T | (() => T)) => {
    const owner = instance();
    const at = owner.at++;

    if (owner.slots.length <= at) {
        const slot = {
            value: typeof init === 'function' ? (init as () => T)() : init,
            set: (update: T | ((prev: T) => T)) => {
                const next =
                    typeof update === 'function' ? (update as (prev: T) => T)(slot.value) : update;

                if (!Object.is(next, slot.value)) {
                    slot.value = next;
                    schedule(owner);
                }
            },
        };

        owner.slots.push(slot);
    }

    const slot = owner.slots[at] as { value: T; set: (update: T | ((prev: T) => T)) => void };

    return [slot.value, slot.set] as const;
};

export const useRef = <T>(init: T) => {
    const owner = instance();
    const at = owner.at++;

    if (owner.slots.length <= at) {
        owner.slots.push({ current: init });
    }

    return owner.slots[at] as { current: T };
};

const memo = <T>(make: () => T, deps: Deps): T => {
    const owner = instance();
    const at = owner.at++;
    const slot = owner.slots[at] as { value: T; deps: Deps } | undefined;

    if (!slot || changed(slot.deps, deps)) {
        owner.slots[at] = { value: make(), deps };
    }

    return (owner.slots[at] as { value: T }).value;
};

export const useMemo = memo;

export const useCallback = <T>(callback: T, deps: Deps): T => memo(() => callback, deps);

export const useEffect = (effect: () => void | (() => void), deps: Deps) => {
    const owner = instance();
    const at = owner.at++;
    const slot = owner.slots[at] as Effect | undefined;

    if (slot && !changed(slot.deps, deps)) {
        return;
    }

    const next: Effect = { deps, cleanup: slot?.cleanup };

    owner.slots[at] = next;
    owner.effects.push(() => {
        next.cleanup?.();
        next.cleanup = effect() ?? undefined;
    });
};

// React's useSyncExternalStore: the store's snapshot at each render, and a
// render when the store says it changed.
export const useSyncExternalStore = <T>(
    subscribe: (listener: () => void) => () => void,
    snapshot: () => T,
): T => {
    const [, setSeen] = useState(snapshot);

    useEffect(() => subscribe(() => setSeen(snapshot)), [subscribe, snapshot]);

    return snapshot();
};

// Every effect here runs right after its render, in order, so a layout
// effect is one more of them.
export const useLayoutEffect = useEffect;

// React's useEffectEvent: one function for every render that calls the
// latest `event`.
export const useEffectEvent = <Args extends unknown[], Result>(
    event: (...args: Args) => Result,
): ((...args: Args) => Result) => {
    const latestRef = useRef(event);

    // After every render, as React updates it.
    useLayoutEffect(() => {
        latestRef.current = event;
    }, undefined);

    return useCallback((...args: Args) => latestRef.current(...args), []);
};

/** Render `hook` and keep it rendered: `result()` is its latest return,
 *  `rerender()` renders it again at once (after the caller changed what it
 *  reads), `settle()` waits until no render or timer-free async work is
 *  pending, and `unmount()` runs every effect's cleanup. */
export const renderHook = <T>(hook: () => T, { rendersLater = false } = {}) => {
    let result: T;
    const owner: Instance = {
        slots: [],
        at: 0,
        effects: [],
        scheduled: false,
        unmounted: false,
        later: rendersLater,
        render: () => {
            current = owner;
            owner.at = 0;

            try {
                result = hook();
            } finally {
                current = null;
            }

            const effects = owner.effects.splice(0);

            for (const effect of effects) {
                effect();
            }
        },
    };

    owner.render();

    return {
        result: () => result,
        rerender: () => owner.render(),
        // Several macrotask turns, so fetch mocks, chained promises and the
        // renders they cause all land.
        settle: async (turns = 20) => {
            for (let turn = 0; turn < turns; turn += 1) {
                await new Promise((resolve) => setImmediate(resolve));
            }
        },
        unmount: () => {
            owner.unmounted = true;

            for (const slot of owner.slots) {
                (slot as Partial<Effect>)?.cleanup?.();
            }
        },
    };
};
