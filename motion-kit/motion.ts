import type { Page } from 'playwright-core';
import postcss from 'postcss';

import type { StateClasses } from './stateClasses.ts';
import { WRAPPER } from './spec.ts';

/**
 * The app's motion, read as data in Chrome before the film's stylesheet drops it, so the cascade,
 * custom properties and shorthands resolve as the Studio resolves them.
 *
 * A toggle is a state class a component adds (stateClasses.ts), or a value the stylesheet names for
 * an attribute. It is listed when it changes the computed value of a property that the element, or
 * one inside it, transitions in the state it lands in.
 */

/** A hook (`v`), `sel` inside a hook, or `sel` alone, as the runtime's `q(v, sel)` reads. */
export type Target = { v?: string; sel?: string };

export type AnimationEntry = Target & {
    pseudo?: '::before' | '::after';
    name: string;
    duration: number;
    timing: string;
    delay: number;
    iterations: number | 'infinite';
    fill: string;
    direction: string;
};

export type Keyframe = { offset: number; style: Record<string, string> };

export type TransitionTiming = {
    property: string;
    duration: number;
    timing: string;
    delay: number;
};

export type TransitionEntry = {
    toggle: 'add' | 'remove' | 'set';
    on: Target;
    element: Target;
    properties: TransitionTiming[];
};

export type Motion = {
    keyframes: Record<string, Keyframe[]>;
    animations: AnimationEntry[];
    transitions: Record<string, TransitionEntry[]>;
};

/** The values each `data-*` or `aria-*` attribute's selectors test for. */
export const attributeValues = (css: string): Record<string, string[]> => {
    const values = new Map<string, Set<string>>();

    postcss.parse(css).walkRules((rule) => {
        for (const match of rule.selector.matchAll(
            /\[((?:data|aria)-[\w-]+)=(?:"([^"]*)"|'([^']*)'|([\w-]+))\]/g,
        )) {
            const name = match[1]!;

            values.set(
                name,
                (values.get(name) ?? new Set()).add(match[2] ?? match[3] ?? match[4]!),
            );
        }
    });

    return Object.fromEntries([...values].map(([name, set]) => [name, [...set].toSorted()]));
};

const OFFSET = /^(from|to|(-?[\d.]+)%)$/;

/** The last rule of a name wins, as in the cascade. */
export const keyframesOf = (css: string, names: Set<string>): Record<string, Keyframe[]> => {
    const found: Record<string, Keyframe[]> = {};

    postcss.parse(css).walkAtRules(/keyframes$/i, (atRule) => {
        const name = atRule.params.trim();

        if (!names.has(name)) {
            return;
        }

        const steps: Keyframe[] = [];

        atRule.walkRules((rule) => {
            const style: Record<string, string> = {};

            rule.walkDecls((decl) => {
                style[decl.prop] = decl.important ? `${decl.value} !important` : decl.value;
            });

            for (const selector of rule.selectors) {
                const match = OFFSET.exec(selector.trim());

                if (!match) {
                    throw new Error(`motion: keyframe "${selector}" of "${name}" is not an offset`);
                }

                const offset =
                    match[1] === 'from' ? 0 : match[1] === 'to' ? 1 : Number(match[2]) / 100;

                steps.push({ offset, style });
            }
        });

        found[name] = steps.toSorted((a, b) => a.offset - b.offset);
    });

    const missing = [...names].filter((name) => !found[name]);

    if (missing.length) {
        throw new Error(`motion: no @keyframes for ${missing.join(', ')}`);
    }

    return found;
};

type PageInput = {
    wrapper: string;
    stateClasses: StateClasses;
    attributes: Record<string, string[]>;
};

type PageOutput = Pick<Motion, 'animations' | 'transitions'> & { refused: string[] };

// Runs in the page: no closure over this module.
const readPage = ({ wrapper, stateClasses, attributes }: PageInput): PageOutput => {
    const root = document.querySelector<HTMLElement>(`.${wrapper}`)!;
    const elements = [root, ...root.querySelectorAll<Element>('*')];
    const refused: string[] = [];

    const target = (element: Element): Target => {
        const steps: string[] = [];
        let node: Element = element;

        while (node !== root && !node.getAttribute('data-v')) {
            const parent = node.parentElement!;

            steps.unshift(`${node.localName}:nth-child(${[...parent.children].indexOf(node) + 1})`);
            node = parent;
        }

        const v = node.getAttribute('data-v');
        const path = steps.length ? `> ${steps.join(' > ')}` : undefined;

        if (v) {
            return path ? { v, sel: path } : { v };
        }

        return { sel: path ? `.${wrapper} ${path}` : `.${wrapper}` };
    };

    const list = (value: string): string[] => {
        const parts: string[] = [];
        let depth = 0;
        let part = '';

        for (const char of value) {
            depth += char === '(' ? 1 : char === ')' ? -1 : 0;

            if (char === ',' && depth === 0) {
                parts.push(part.trim());
                part = '';
            } else {
                part += char;
            }
        }

        return [...parts, part.trim()];
    };
    const seconds = (value: string) =>
        Math.round(parseFloat(value) * (value.endsWith('ms') ? 1 : 1000)) / 1000;
    const nth = (values: string[], index: number) => values[index % values.length]!;

    const animations: AnimationEntry[] = [];

    for (const element of elements) {
        for (const pseudo of [null, '::before', '::after'] as const) {
            const style = getComputedStyle(element, pseudo);

            if (pseudo && style.content === 'none') {
                continue;
            }

            const names = list(style.animationName);

            names.forEach((name, index) => {
                if (name === 'none') {
                    return;
                }

                const iterations = nth(list(style.animationIterationCount), index);

                animations.push({
                    ...target(element),
                    ...(pseudo ? { pseudo } : {}),
                    name,
                    duration: seconds(nth(list(style.animationDuration), index)),
                    timing: nth(list(style.animationTimingFunction), index),
                    delay: seconds(nth(list(style.animationDelay), index)),
                    iterations: iterations === 'infinite' ? 'infinite' : Number(iterations),
                    fill: nth(list(style.animationFillMode), index),
                    direction: nth(list(style.animationDirection), index),
                });
            });
        }
    }

    const transitioned = (element: Element): TransitionTiming[] => {
        const style = getComputedStyle(element);
        const properties = list(style.transitionProperty);
        const durations = list(style.transitionDuration);
        const timings = list(style.transitionTimingFunction);
        const delays = list(style.transitionDelay);

        return properties.flatMap((property, index) => {
            const duration = seconds(nth(durations, index));
            const delay = seconds(nth(delays, index));

            if (property === 'none' || property.startsWith('--') || duration + delay <= 0) {
                return [];
            }

            if (property === 'all') {
                refused.push(`"transition: all" on ${JSON.stringify(target(element))}`);

                return [];
            }

            return [{ property, duration, timing: nth(timings, index), delay }];
        });
    };

    type Toggle = { key: string; toggle: TransitionEntry['toggle']; on: Element; flip: () => void };

    const toggles: Toggle[] = [];
    // With the values the fragment's elements have, so an active tab can turn inactive too.
    const valuesOf = new Map(
        Object.entries(attributes).map(([name, values]) => [name, new Set(values)]),
    );

    for (const element of elements) {
        for (const [name, values] of valuesOf) {
            const value = element.getAttribute(name);

            if (value !== null) {
                values.add(value);
            }
        }
    }

    for (const element of elements) {
        const states = new Set([...element.classList].flatMap((name) => stateClasses[name] ?? []));

        for (const state of states) {
            toggles.push({
                key: `.${state}`,
                toggle: element.classList.contains(state) ? 'remove' : 'add',
                on: element,
                flip: () => element.classList.toggle(state),
            });
        }

        for (const name of element.getAttributeNames()) {
            const current = element.getAttribute(name)!;

            for (const value of valuesOf.get(name) ?? []) {
                if (value !== current) {
                    toggles.push({
                        key: `[${name}="${value}"]`,
                        toggle: 'set',
                        on: element,
                        flip: () =>
                            element.setAttribute(
                                name,
                                element.getAttribute(name) === value ? current : value,
                            ),
                    });
                }
            }
        }
    }

    // With motion off, so a running animation or transition cannot show its start value.
    const still = document.createElement('style');

    still.textContent =
        '*, *::before, *::after { animation: none !important; transition: none !important; }';
    document.head.append(still);

    // From the typed OM: unlike getComputedStyle's values, sizes do not change with layout, so a
    // toggle that only hides an ancestor changes nothing here.
    const at = (element: Element, properties: TransitionTiming[]) => {
        const style = element.computedStyleMap();

        return properties.map(({ property }) => String(style.get(property)));
    };
    const transitions: Record<string, TransitionEntry[]> = {};

    for (const { key, toggle, on, flip } of toggles) {
        const subtree = [on, ...on.querySelectorAll('*')];

        flip();
        still.disabled = true;

        const timings = subtree.map(transitioned);

        still.disabled = false;

        const after = subtree.map((element, index) => at(element, timings[index]!));

        flip();

        subtree.forEach((element, index) => {
            const before = at(element, timings[index]!);
            const properties = timings[index]!.filter(
                (_, which) => before[which] !== after[index]![which],
            );

            if (properties.length) {
                (transitions[key] ??= []).push({
                    toggle,
                    on: target(on),
                    element: target(element),
                    properties,
                });
            }
        });
    }

    still.remove();

    return { animations, transitions, refused };
};

/** `motionCss` is the stylesheet with its motion kept. Throws on a transition it cannot read. */
export const readMotion = async (
    page: Page,
    { motionCss, stateClasses }: { motionCss: string; stateClasses: StateClasses },
): Promise<Motion> => {
    const { animations, transitions, refused } = await page.evaluate(readPage, {
        wrapper: WRAPPER,
        stateClasses,
        attributes: attributeValues(motionCss),
    });

    if (refused.length) {
        throw new Error(`motion: cannot read ${refused.join('; ')}`);
    }

    return {
        keyframes: keyframesOf(motionCss, new Set(animations.map(({ name }) => name))),
        animations,
        transitions,
    };
};
