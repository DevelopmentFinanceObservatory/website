import classNames from 'classnames';
import { useEffect, useReducer } from 'react';

import { useStudioModel } from '../../../hooks/studioContext';
import { TIDY_LABELS } from '../../../hooks/useTidyButton';
import { usePromptShell } from '../shellContext';
import { TextButton } from './parts/TextButton';
import styles from './SessionPanel.module.scss';

const GATHER_LABELS = { gather: 'Gather on the canvas', undo: 'Undo' } as const;

/** A TextButton's words for each of its faces, stacked in one cell so the
 *  button keeps the width of its longest face and stays under the pointer
 *  when its words change. Only the shown face is read. */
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
 * Sends the outcomes of Tidy, Gather and their Undo to the Prompt shell's
 * polite live region while the panel is mounted. The cleanup clears the
 * model's ref only while it holds this panel's function.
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

/**
 * The `Cards` section's head button, which reads `Tidy canvas`, `Undo` for
 * the window after a tidy or a gather that changed the board, and
 * `Already tidy` for a moment after a press that changed nothing. Absent on
 * a phone, where every row holds one card, and while fewer than two cards
 * are on the canvas.
 */
export const TidyCanvasButton = ({ cards }: { cards: number }) => {
    const { board, phone } = useStudioModel();
    const { tidy, canUndo } = board;

    if (phone || cards < 2) return null;

    // The board drops its snapshot on any change of its rows, which ends
    // the Undo before its timer does.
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
 * The `Gather on the canvas` button of a question's page. It pulls the
 * question's cards on the canvas (`ids`, in canvas order) together, and
 * reads `Undo` while that gather can be undone. Unavailable while the
 * question's turn has cards on the way, since a gather would leave their
 * placeholders behind, and while the cards already sit together.
 */
export const GatherCardsButton = ({ turn, ids }: { turn: number; ids: string[] }) => {
    const { board, chat } = useStudioModel();
    // Whether the cards sit together is the board's to say, and a move on
    // the board renders nothing here, so the button reads it again when the
    // reader reaches it.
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
