'use client';

import { type RefObject, useEffect, useRef, useState } from 'react';

import type { BoardActions } from '../canvas/Whiteboard';

export const TIDY_LABELS = {
    tidy: 'Tidy canvas',
    undo: 'Undo',
    tidied: 'Already tidy',
} as const;
const UNDO_MS = 6000;
const TIDIED_MS = 2000;

export type TidyFace = keyof typeof TIDY_LABELS;

export type TidyButton = {
    face: TidyFace;
    press: (canUndo: boolean) => void;
    gathered: (ids: string[]) => void;
    undoesGather: (ids: string[], canUndo: boolean) => boolean;
    undo: () => void;
};

const groupKey = (ids: string[]) => ids.join('\n');

/**
 * The state of the Tidy canvas button and the Undo window it shares with Gather. Each outcome goes
 * to `announce` for a polite live region.
 */
export const useTidyButton = (
    actionsRef: RefObject<BoardActions | null>,
    announce: (text: string) => void,
): TidyButton => {
    const [face, setFace] = useState<TidyFace>('tidy');
    const [undoes, setUndoes] = useState<'tidy' | 'gather'>('tidy');
    const [gatheredKey, setGatheredKey] = useState<string | null>(null);
    const timer = useRef(0);

    useEffect(() => () => window.clearTimeout(timer.current), []);

    const hold = (next: TidyFace, ms: number) => {
        window.clearTimeout(timer.current);
        setFace(next);
        timer.current = window.setTimeout(() => setFace('tidy'), ms);
    };

    const undo = () => {
        const actions = actionsRef.current;

        if (!actions || face !== 'undo') {
            return;
        }

        window.clearTimeout(timer.current);
        setFace('tidy');

        if (actions.undo() === 'changed') {
            announce(undoes === 'gather' ? 'Gather undone' : 'Tidy undone');
        }
    };

    const press = (canUndo: boolean) => {
        const actions = actionsRef.current;

        if (!actions || face === 'tidied') {
            return;
        }

        if (face === 'undo' && canUndo) {
            undo();

            return;
        }

        if (actions.tidy() === 'changed') {
            setUndoes('tidy');
            hold('undo', UNDO_MS);
            announce('Canvas tidied');
        } else {
            hold('tidied', TIDIED_MS);
            announce('Canvas already tidy');
        }
    };

    const gathered = (ids: string[]) => {
        setUndoes('gather');
        setGatheredKey(groupKey(ids));
        hold('undo', UNDO_MS);
        announce('Cards gathered');
    };

    const undoesGather = (ids: string[], canUndo: boolean) =>
        canUndo && face === 'undo' && undoes === 'gather' && gatheredKey === groupKey(ids);

    return { face, press, gathered, undoesGather, undo };
};
