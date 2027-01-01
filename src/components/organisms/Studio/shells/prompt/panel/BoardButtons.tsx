import classNames from 'classnames';
import { useEffect, useReducer } from 'react';

import { useStudioModel } from '../../../hooks/studioContext';
import { TIDY_LABELS } from '../../../hooks/useTidyButton';
import { usePromptShell } from '../shellContext';
import { TextButton } from './parts/TextButton';
import styles from './SessionPanel.module.scss';

const GATHER_LABELS = { gather: 'Gather on the canvas', undo: 'Undo' } as const;

/**
 * A button's words for each of its faces, stacked in one cell so the button keeps the width of its
 * longest face and stays under the pointer. Only the shown face is read.
 */
const Faces = <Face extends string>({
    labels,
    shown,
}: {
    labels: Readonly<Record<Face, string>>;
    shown: Face;
}) =>
    Object.entries<string>(labels).map(([face, label]) => (
        <span key={face} className={styles.face} data-shown={face === shown}>
            {label}
        </span>
    ));

/**
 * Sends the outcomes of Tidy, Gather and their Undo to the shell's polite live region. The cleanup
 * clears the model's ref only while it is this panel's function.
 */
export const useBoardAnnounce = () => {
    const { board } = useStudioModel();
    const { announce } = usePromptShell();
    const { announceRef } = board;

    useEffect(() => {
        const own = (text: string) => announce(text);

        announceRef.current = own;

        return () => {
            if (announceRef.current === own) announceRef.current = null;
        };
    }, [announceRef, announce]);
};

export const TidyCanvasButton = ({ cards }: { cards: number }) => {
    const { board, phone } = useStudioModel();
    const { tidy, canUndo } = board;

    if (phone || cards < 2) return null;

    const shown = tidy.face === 'undo' && !canUndo ? 'tidy' : tidy.face;

    return (
        <TextButton
            className={classNames(styles.faces, styles.facesEnd)}
            data-sp-key="tidy"
            aria-disabled={shown === 'tidied' || undefined}
            onClick={() => tidy.press(canUndo)}
        >
            <Faces labels={TIDY_LABELS} shown={shown} />
        </TextButton>
    );
};

/**
 * `ids` are the question's cards on the canvas, in canvas order. Unavailable while the question's
 * turn has cards on the way, since a gather would leave their placeholders behind, and while the
 * cards already sit together.
 */
export const GatherCardsButton = ({ turn, ids }: { turn: number; ids: string[] }) => {
    const { board, chat } = useStudioModel();
    const [, reread] = useReducer((count: number) => count + 1, 0);

    if (ids.length < 2) return null;

    const coming = chat.coming.some((card) => card.turn === turn);
    const undo = !coming && board.gather.undoable(ids);
    const blocked = coming || (!undo && !board.gather.can(ids));

    const press = () => {
        if (coming) return;

        if (board.gather.undoable(ids)) {
            board.gather.undo();
        } else if (board.gather.can(ids)) {
            board.gather.run(ids);
        }
    };

    return (
        <TextButton
            className={styles.faces}
            data-sp-key="gather"
            aria-disabled={blocked || undefined}
            onPointerEnter={reread}
            onFocus={reread}
            onClick={press}
        >
            <Faces labels={GATHER_LABELS} shown={undo ? 'undo' : 'gather'} />
        </TextButton>
    );
};
