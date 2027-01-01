import { useEffect, useRef, useState } from 'react';

import { usePromptShell } from '../../shellContext';

export const CONFIRM_MS = 1600;

export type Outcome = 'done' | 'failed';

export type OutcomeWords = {
    done?: string;
    failed: string;
};

/**
 * Runs a panel control's action (a copy, an image) and announces how it ended. A rejection, or a
 * result of `false`, is a failure. The action is called before anything is awaited, so a clipboard
 * write it starts runs inside the click.
 */
export const useConfirm = () => {
    const { announce } = usePromptShell();
    const [outcome, setOutcome] = useState<Outcome | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => () => clearTimeout(timer.current), []);

    const run = async (action: () => unknown, words: OutcomeWords): Promise<void> => {
        let ended: Outcome;

        try {
            ended = (await action()) === false ? 'failed' : 'done';
        } catch (error) {
            console.error(error);
            ended = 'failed';
        }

        const said = ended === 'done' ? words.done : words.failed;

        clearTimeout(timer.current);

        if (!said) {
            setOutcome(null);

            return;
        }

        setOutcome(ended);
        announce(said);
        timer.current = setTimeout(() => setOutcome(null), CONFIRM_MS);
    };

    return { outcome, run };
};
