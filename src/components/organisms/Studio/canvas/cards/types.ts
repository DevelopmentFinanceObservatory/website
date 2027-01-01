import type { CardView } from '../layout';

import type { CardLive } from '@/lib/studio/liveCards';
import type { UnitChoice, UnitOffer } from '@/lib/studio/wire';

export type FitReport = {
    rows: number;
    width: number;
    // False for a first pass that a later one corrects (a ranking before Chart.js lays out).
    settled: boolean;
    // True when the height follows a stored shape: a chart's ratio, a ranking's row pitch, or the
    // rows a table of more than three rows shows.
    shaped: boolean;
    // The heights the card can take at `width`. `tidyMin` is the least height Tidy gives the card,
    // which a table sets at the height of the rows it shows, so that Tidy never hides a row. Absent
    // means `min`.
    flex: { min: number; max: number; ideal: number; tidyMin?: number };
    asked?: number;
};

export type CardExtras = {
    pinned: boolean;
    title: string;
    // null = the stat card (a single number has nothing to re-visualise).
    view: CardView | null;
    // Which views this card's data supports (line needs ≥2 points). Empty hides the switcher.
    viewChoices: CardView[];
    onPin: () => void;
    onRemove: () => void;
    onAsk: () => void;
    // Null or absent on a card whose frame offers no other unit and on a sheet where no turn can
    // run, and the row is hidden.
    unitOffer?: UnitOffer | null;
    onChangeUnit?: ((unit: UnitChoice) => void) | null;
    // Why the card's changes wait (`changesHeld`), or null when they can go.
    unitHeld?: string | null;
    // Null when the card has no rows to give (a text card), and the download menu offers the image
    // alone.
    onDownload: (() => void) | null;
    // Writes the card itself to a PNG. Null on a read-only sheet and on a card still fading out.
    // With both null the download button is hidden.
    onDownloadImage: (() => void) | null;
    onEdit: () => void;
    editLabel: string;
    // Null on a card with no frame behind it (a text card).
    onInfo?: (() => void) | null;
    note?: string;
    onNote: (() => void) | null;
    onRemoveNote: (() => void) | null;
    onView: (view: CardView) => void;
    onShare: (() => void) | null;
    // Opens the research plan that made the card. Absent on a card no plan made, and in the classic
    // layout.
    onViewPlan?: (() => void) | null;
    onMenuOpenChange?: (open: boolean) => void;
    menuFit?: boolean;
    // Each steps the card one place in reading order, null at that end of the board (the row is
    // disabled). Absent on a read-only sheet and on a fading card, and the rows are hidden.
    move?: { earlier: (() => void) | null; later: (() => void) | null };
    readOnly?: boolean;
    // A data card of a live share: the share's id and creation time, and whether this card is
    // loading, drawn on current data, or failed. Absent on a text card and on every card of a
    // snapshot.
    live?: CardLive;
    // What the card says when its data may not be the latest. Absent when it is current, and where
    // one line over the canvas says it for every card.
    staleLine?: string;
};
