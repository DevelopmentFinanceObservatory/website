import type { CardView } from '@/components/organisms/Studio/canvas/layout';
import type { OwedRemoval } from '@/lib/studio/owedRemovals';
import type { ChatMessage, TurnWidget } from '@/components/organisms/Studio/hooks/useChat';
import type { SessionTitle } from '@/lib/chat/sessionTitle';
import type { CardRef, TextWidget } from '@/lib/chat/widgets';
import type { ActivityEntry } from '@/lib/studio/activity';
import type { CanvasBaseline } from '@/lib/studio/composition';
import type { StudioTheme } from '@/lib/studio/theme';

export type CardLayout = Record<string, { col: number; row: number; w: number; h: number }>;

// The board leaves the lines of these cards as they are until Tidy.
export type ReaderMarks = Record<string, 'moved' | 'sized' | 'tidied'>;

export type SavedConversation = {
    id: string;
    // Restored so follow-ups keep the server-side context while that conversation is still alive.
    sessionId: string | null;
    componentRefs?: CardRef[];
    title: string;
    sessionTitle?: SessionTitle;
    updatedAt: number;
    messages: ChatMessage[];
    widgets: TurnWidget[];
    activity?: ActivityEntry[];
    turnCount: number;
    // The harness canvas the conversation last saw. Absent from older saves.
    canvas?: CanvasBaseline | null;
    localIds?: string[];
    // Cards the user took off whose removal the harness has not confirmed. Each stays off the
    // canvas.
    owedRemovals?: OwedRemoval[];
    pinnedIds: string[];
    // The cards the harness never held that the user took off. A save from before `canvas`, or
    // whose `canvas` names a composition and has no `pinned`, lists harness cards here too.
    removedIds: string[];
    // From before `canvas`: the unpinned cards of older turns still shown, and the turn that set
    // belongs to.
    graceIds?: string[];
    graceTurn?: number;
    // Rects at the owner's view width when saved, for a reader without `order`.
    layout: CardLayout;
    // Rows of cells of card ids, left to right and top to bottom.
    order?: string[][][];
    // The cells a content card is kept over the height its content needs. Only non-zero entries are
    // written.
    pads?: Record<string, number>;
    // `tidied` is a card the reader resized before Tidy packed its line.
    mine?: ReaderMarks;
    // The turns hidden because their data was withdrawn, and by that data's address the first turn
    // asked after it was found withdrawn.
    withheld?: { turns: number[]; askedFrom?: Record<string, number> };
    theme?: StudioTheme;
    views?: Record<string, CardView>;
    // Width over height, by widget id. Absent for the default.
    ratios?: Record<string, number>;
    // Cells per bar, by widget id. Absent for the default.
    pitches?: Record<string, number>;
    shownRows?: Record<string, number>;
    textCards?: TextWidget[];
    titles?: Record<string, string>;
    notes?: Record<string, string>;
    // No share has these. What came after a Chat + Canvas share is only in the owner's copy, and
    // the chat marks where it begins.
    shareMarks?: ShareMark[];
    // The server ignores a save whose stored row has the same writer and a higher number. A copy
    // into another conversation drops both.
    saveWriter?: string;
    saveSeq?: number;
    // The writer and number of the save that last wrote the session part, which the server sets. In a
    // save on its way, those of the session part the page opened.
    sessionSave?: [writer: string, seq: number];
};

export type ShareMark = {
    messageIndex: number;
    shareId: string;
    at: number;
    // Absent for Chat + Canvas, the one kind with a marker in the chat.
    kind?: 'canvas' | 'card';
    title?: string;
    // How many user messages the share had, which places the marker.
    userMessages?: number;
    // A turn stamped later sits beyond the mark wherever a state read placed it.
    turnCount?: number;
};
