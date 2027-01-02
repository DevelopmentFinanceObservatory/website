/* eslint-disable @typescript-eslint/no-explicit-any -- wireSpecOf reads the unnormalised wire fixture */
import { type HydratedPart, knownPart, type Part } from '../../types.ts';
import { fixtures, type FixtureName } from './index.ts';
import { resolution } from './resolution.ts';

/** The fixture's normalized parts as a settled run holds them. */
export function hydratedParts(name: FixtureName): HydratedPart[] {
    const parts: Part[] = resolution(fixtures[name]).parts;

    return parts.map((part, index) => {
        const known = knownPart(part);

        return {
            index,
            variableText: part.variable_text ?? null,
            part,
            hydratedSpec: known?.status === 'definite' ? known.spec : null,
            observationsPending: false,
            phase: 'done',
            editError: null,
        };
    });
}

export const wireSpecOf = (name: FixtureName, index = 0) =>
    (fixtures[name] as any).parts[index].spec;
