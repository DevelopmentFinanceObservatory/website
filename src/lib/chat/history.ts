import type { CardView } from '@/components/organisms/Studio/canvas/layout';
import type { OwedRemoval } from '@/lib/studio/owedRemovals';
import type { ChatMessage, TurnWidget } from '@/components/organisms/Studio/hooks/useChat';
import type { SessionTitle } from '@/lib/chat/sessionTitle';
import type { CardRef, TextWidget } from '@/lib/chat/widgets';
import type { ActivityEntry } from '@/lib/studio/activity';
import type { CanvasBaseline } from '@/lib/studio/composition';
import type { StudioTheme } from '@/lib/studio/theme';

/**
 * A saved Studio conversation — the whole thing: transcript, canvas widgets
 * (with their turn tags), activity, pin/removal state and the exact card
 * layout, so "My History" can reopen a canvas as it was left. Stored per
 * account on the server (see historyClient.ts / conversationStore.ts).
 */

export type CardLayout = Record<string, { col: number; row: number; w: number; h: number }>;

// The cards the reader moved or resized, by widget id. The board leaves their
// lines as they are until the reader tidies it.
export type ReaderMarks = Record<string, 'moved' | 'sized' | 'tidied'>;

export type SavedConversation = {
    id: string;
    // The agent's conversation id — restored so follow-ups keep the
    // server-side context while that conversation is still alive.
    sessionId: string | null;
    // Refs known to this session; inherited cards in a shared copy are excluded.
    componentRefs?: CardRef[];
    title: string;
    // The names `title` was chosen from. titleOfSave reads a save without
    // them.
    sessionTitle?: SessionTitle;
    updatedAt: number;
    messages: ChatMessage[];
    widgets: TurnWidget[];
    // The Activity trace (steps per turn).
    activity?: ActivityEntry[];
    turnCount: number;
    // The harness canvas the conversation last saw (useChat's canvasRef):
    // its ids are the harness cards the canvas shows (canvasWidgetsOf).
    // Optional: saves from before this didn't have it.
    canvas?: CanvasBaseline | null;
    // A fork's inherited cards, which the harness session never held and no
    // manifest of the fork names. Optional: only a fork has them.
    localIds?: string[];
    // The harness cards the user took off whose removal the harness has not
    // confirmed (src/lib/studio/owedRemovals.ts). Each stays off the canvas.
    // Optional: saves from before this didn't have it.
    owedRemovals?: OwedRemoval[];
    pinnedIds: string[];
    // The cards the harness never held (`localIds`, text cards) that the
    // user took off the canvas. A save from before `canvas` also lists
    // harness cards here, and so does one whose `canvas` names a composition
    // and carries no `pinned`, which owes their removal (owedRemovalsOf).
    removedIds: string[];
    // In a save from before `canvas`, the unpinned cards of older turns its
    // canvas still showed, and the turn that set belongs to (a later turn
    // made it stale). Only the legacy rule reads them (legacyCanvasWidgetsOf).
    graceIds?: string[];
    graceTurn?: number;
    // Each card's `col` and `row` at the owner's view width when saved, and
    // its own `w` and `h`. A save with `order` loads from `order`. A reader
    // without `order` uses these rects, which keep the cards apart.
    layout: CardLayout;
    // The board's rows, left to right, each a list of cells, each a stack of
    // card ids, top to bottom. A save without it loads from `layout`.
    order?: string[][][];
    // The cells a content card (table, key number, note) is held over the
    // height its content needs, by widget id. Only non-zero entries are
    // written. A save without it gives a key number its pad from its saved
    // height and every other card none.
    pads?: Record<string, number>;
    // The cards the reader moved or resized, `tidied` for one they resized
    // before Tidy packed its line. A save without it has them read from its
    // widths and the heights and row counts it holds (useSlots).
    mine?: ReaderMarks;
    // The turns whose answers are hidden because their data was withdrawn, kept
    // for when the card that showed it is gone, and by the address of that
    // data the first turn asked after it was found withdrawn
    // (src/lib/studio/withdrawnCards.ts).
    withheld?: { turns: number[]; askedFrom?: Record<string, number> };
    // Canvas theme (Customize).
    theme?: StudioTheme;
    // Per-card visualisation picked in the kebab (chart↔table↔line).
    views?: Record<string, CardView>;
    // The plot ratio (width over height) a card's dragged height set, by
    // widget id; a card without one holds the default (chartFit).
    ratios?: Record<string, number>;
    // The row pitch (cells per bar) a ranking's height set, by widget id. A
    // card without one holds the default (chartFit).
    pitches?: Record<string, number>;
    // The body rows a table card shows, by widget id. A card without one
    // shows the default (TableCard).
    shownRows?: Record<string, number>;
    // User-authored text cards (Add Text Card).
    textCards?: TextWidget[];
    // Renamed card titles (menu → Edit Title), by widget id.
    titles?: Record<string, string>;
    // User notes on data cards (menu → Add Note), by widget id.
    notes?: Record<string, string>;
    // The links made from the conversation, which the Share dialog lists.
    // Where the transcript was shared (Chat + Canvas), what came after the
    // share is only in the owner's copy, and the chat shows a "beyond this
    // point" marker there (see shareMarkAfter). No share holds them.
    shareMarks?: ShareMark[];
    // The writer that built this snapshot (a random id minted once per
    // useConversationSave mount) and the snapshot's sequence number from it.
    // The server ignores a save whose stored row has the same writer and a
    // higher number, and always writes a document without both fields. A
    // copy into another conversation (forkOf, pruneForShare) drops both.
    saveWriter?: string;
    saveSeq?: number;
    // The writer and number of the save that last wrote the session part (saveChanges.ts). In a save
    // on its way, those of the session part the page opened. The server sets it.
    sessionSave?: [writer: string, seq: number];
};

export type ShareMark = {
    messageIndex: number;
    shareId: string;
    at: number;
    // A link to the canvas or to one card, with the card's title. Absent for
    // Chat + Canvas, the one kind with a marker in the chat.
    kind?: 'canvas' | 'card';
    title?: string;
    // User messages (prompts and answers) the share held — where the marker
    // goes (see shareMarkAfter). Optional: marks from before this didn't
    // have it.
    userMessages?: number;
    // The page's turn count when shared: a turn stamped later sits beyond
    // the mark wherever a state read placed it (see shareMarkAfter).
    // Optional: marks from before this didn't have it.
    turnCount?: number;
};
