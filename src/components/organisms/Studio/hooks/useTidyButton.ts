'use client';

import { type RefObject, useEffect, useRef, useState } from 'react';

import type { BoardActions } from '../canvas/Whiteboard';

// The Tidy button's three faces. Each face after a press holds the button for
// a while: Undo for UNDO_MS, while the board keeps its undo snapshot, and
// Already tidy for TIDIED_MS.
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
    // `canUndo` is true while the board holds the snapshot an Undo restores.
    press: (canUndo: boolean) => void;
    // Called after a gather changes the board, so the button and that
    // group's menu offer its Undo.
    gathered: (ids: string[]) => void;
    // Whether the Undo restores the board from before the gather of `ids`.
    undoesGather: (ids: string[], canUndo: boolean) => boolean;
    // The group menu's Undo, which leaves the button on its Tidy face too.
    undo: () => void;
};

const groupKey = (ids: string[]) => ids.join('\n');

/**
 * The state of the Tidy canvas button and the Undo window it shares with
 * Gather. The Studio's model holds it, so Gather can put the button into its
 * Undo face. Each outcome goes to `announce` for a polite live region:
 * `Canvas tidied`, `Canvas already tidy`, `Cards gathered`, `Tidy undone`
 * and `Gather undone`.
 */
export const useTidyButton = (
    actionsRef: RefObject<BoardActions | null>,
    announce: (text: string) => void,
): TidyButton => {
    const [face, setFace] = useState<TidyFace>('tidy');
    const [undoes, setUndoes] = useState<'tidy' | 'gather'>('tidy');
    // The card group the last gather pulled together.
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
