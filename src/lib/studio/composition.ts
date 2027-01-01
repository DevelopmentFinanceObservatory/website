import type { ChatMessage } from '@/components/organisms/Studio/hooks/useChat';

import { withHarnessPins } from './canvasEdits.ts';
import type { CompositionManifest, MutationOperation } from './wire';

import { isHarnessCard, legacyCanvasWidgetsOf, type CanvasState } from '../chat/canvas.ts';

/** The harness canvas this page last saw. A null `compositionId` marks a legacy canvas: the cards
 *  of a save from before the page kept the manifest. `pinned` is absent there and on older
 *  baselines, and `revisions` (each card's block) on older baselines. */
export type CanvasBaseline = {
    compositionId: string | null;
    revision: number;
    ids: string[];
    pinned?: string[];
    revisions?: Record<string, number>;
};

/** The save's baseline, or a legacy canvas for a save from before the page kept the manifest, which
 *  is one whose prompts have no turn, page or harness. A later save with no baseline saw no
 *  manifest and starts with none. A fork's inherited cards (`localIds`) are no harness cards, so
 *  the baseline leaves them out. */
export const restoreCanvas = (
    saved:
        | ({
              sessionId: string | null;
              canvas?: CanvasBaseline | null;
              messages: readonly ChatMessage[];
          } & Pick<CanvasState, 'widgets'> &
              Partial<Omit<CanvasState, 'widgets'>>)
        | undefined,
): CanvasBaseline | null => {
    if (!saved?.sessionId) {
        return null;
    }

    if (saved.canvas) {
        return saved.canvas;
    }

    if (
        saved.messages.some(
            (message) =>
                message.role === 'user' &&
                (message.turn !== undefined || message.harnessTurn !== undefined),
        )
    ) {
        return null;
    }

    const removed = new Set([...(saved.removedIds ?? []), ...(saved.localIds ?? [])]);

    return {
        compositionId: null,
        revision: -1,
        ids: legacyCanvasWidgetsOf({
            widgets: saved.widgets,
            pinnedIds: saved.pinnedIds ?? [],
            graceIds: saved.graceIds,
            graceTurn: saved.graceTurn,
        })
            .filter((widget) => !removed.has(widget.id))
            .map((widget) => widget.id),
    };
};

export type TakenManifest = { baseline: CanvasBaseline; local: string[] };

/**
 * Null for a manifest of the same composition no newer than the baseline, which arrived late.
 * Within one composition a card the manifest lacks is one the harness removed.
 * Another composition (a forked conversation's new session, or one the harness started afresh under
 * the same id) has none of the old cards, so those it lacks come back as `local`, and its manifests
 * cannot take them off. After a legacy canvas `local` is empty, since `createLegacyCanvas` decides
 * those.
 */
export const takeManifest = (
    previous: CanvasBaseline | null,
    manifest: CompositionManifest,
): TakenManifest | null => {
    if (
        previous?.compositionId === manifest.composition_id &&
        manifest.revision <= previous.revision
    ) {
        return null;
    }

    const ids = manifest.blocks.map((block) => block.component_id);
    const held = new Set(ids);
    const replaced =
        previous?.compositionId != null && previous.compositionId !== manifest.composition_id;

    return {
        baseline: {
            compositionId: manifest.composition_id,
            revision: manifest.revision,
            ids,
            pinned: manifest.blocks
                .filter((block) => block.pinned)
                .map((block) => block.component_id),
            revisions: Object.fromEntries(
                manifest.blocks.map((block) => [block.component_id, block.revision]),
            ),
        },
        local: replaced ? previous.ids.filter((id) => !held.has(id)) : [],
    };
};

/** For `remove` edits the harness refused with "no block": the baseline's cards came from a
 *  manifest of this composition, so the harness had each once and has since removed it. The
 *  revision stays, so the next manifest is taken. Null when the baseline is legacy or has none of
 *  `ids`. */
export const withoutRemovedCards = (
    baseline: CanvasBaseline | null,
    ids: readonly string[],
): CanvasBaseline | null => {
    if (baseline?.compositionId == null || !ids.some((id) => baseline.ids.includes(id))) {
        return null;
    }

    const gone = new Set(ids);

    return {
        ...baseline,
        ids: baseline.ids.filter((id) => !gone.has(id)),
        ...(baseline.pinned ? { pinned: baseline.pinned.filter((id) => !gone.has(id)) } : {}),
    };
};

/** The cards a legacy save's canvas hid, with the revision the save had each at, or null where the
 *  save does not know it. A fork's named inherited cards are left out. */
export const legacyHiddenCards = (
    saved: { widgets: readonly { id: string }[]; localIds?: readonly string[] },
    baseline: CanvasBaseline,
    revisions: ReadonlyMap<string, number>,
): Map<string, number | null> => {
    const shown = new Set([...baseline.ids, ...(saved.localIds ?? [])]);

    return new Map(
        saved.widgets
            .filter((widget) => !shown.has(widget.id))
            .map((widget) => [widget.id, revisions.get(widget.id) ?? null] as const),
    );
};

/** The cards of a legacy save that no harness turn produced, such as a fork's inherited cards. The
 *  `hidden` ones stay off the canvas. */
export type LegacyLocal = { shown: string[]; hidden: string[] };

/** When the page leaves its harness session every card turns local. The ones its canvas showed stay
 *  shown and the rest are hidden, so Add brings a hidden one back on the page alone. `canvasIds` is
 *  null for a page with no manifest baseline, which keeps the cards it shows (`shownIds`). */
export const sessionLeftCards = (
    canvasIds: readonly string[] | null,
    widgets: readonly { id: string }[],
    shownIds: readonly string[] = [],
): LegacyLocal => {
    const ids = widgets.map((widget) => widget.id);
    const shown = canvasIds ?? ids.filter((id) => shownIds.includes(id));

    return { shown: [...shown], hidden: ids.filter((id) => !shown.includes(id)) };
};

/**
 * A legacy canvas while the harness's manifest is brought to it. The harness has every card such a
 * conversation drew, because the page that saved it never reported the cards its turn rule hid.
 * The first manifest offered waits for `produced`, the ids of every card the session's turns drew,
 * and a null there leaves the canvas legacy. Then one request, against the manifest's revision,
 * removes each card the save hid and pins each card the page shows pinned. A card the save never
 * had, one revised since, and one whose saved revision is unknown all stay. `pinned` takes each
 * `pin` and `unpin` the page has sent since, so the take undoes no unpin made meanwhile.
 * `onLocal` hears the saved cards no harness turn produced, then `onTake` the manifest that answers
 * and any later one offered meanwhile. A card a turn produced that the manifest lacks is one the
 * harness removed, so it leaves the canvas.
 * Until the take the canvas shows `ids()`. A failed request, a stale revision included, leaves the
 * canvas legacy, so the next open tries again.
 */
export const createLegacyCanvas = ({
    ids,
    hidden,
    pinned,
    produced,
    mutate,
    onTake,
    onLocal,
    onChange,
}: {
    ids: readonly string[];
    hidden: ReadonlyMap<string, number | null>;
    pinned: readonly string[];
    produced: Promise<ReadonlySet<string> | null>;
    mutate: (
        operations: MutationOperation[],
        expectedRevision: number,
    ) => Promise<CompositionManifest | null>;
    onTake: (manifest: CompositionManifest) => void;
    onLocal: (local: LegacyLocal) => void;
    onChange: (ids: string[]) => void;
}) => {
    const shown = new Set(ids);
    const pins = new Set(pinned);
    // The cards the user took off whose `remove` the harness refused, since it never had them. Each
    // stays local and off the canvas.
    const unheld = new Set<string>();
    let state: 'waiting' | 'reading' | 'sent' | 'failed' | 'taken' = 'waiting';
    let later: CompositionManifest | null = null;
    let taken: ReadonlySet<string> = new Set();
    let drawn: ReadonlySet<string> = new Set();

    const newest = (manifest: CompositionManifest) =>
        later && later.revision >= manifest.revision ? later : manifest;

    const take = (manifest: CompositionManifest, local: LegacyLocal) => {
        state = 'taken';
        taken = new Set(manifest.blocks.map((block) => block.component_id));

        if (local.shown.length > 0 || local.hidden.length > 0) {
            onLocal(local);
        }

        onTake(manifest);

        if (later && later.revision > manifest.revision) {
            onTake(later);
        }

        later = null;
    };

    const bring = async (manifest: CompositionManifest): Promise<void> => {
        const held = new Set(manifest.blocks.map((block) => block.component_id));
        const ownless = (id: string) => !held.has(id) && !drawn.has(id);
        const local = {
            shown: [...shown].filter(ownless),
            hidden: [...new Set([...hidden.keys(), ...unheld])].filter(
                (id) => !shown.has(id) && ownless(id),
            ),
        };
        const removed = manifest.blocks
            .filter((block) => {
                const revision = hidden.get(block.component_id);

                return (
                    revision !== undefined &&
                    revision !== null &&
                    block.revision <= revision &&
                    !shown.has(block.component_id)
                );
            })
            .map((block) => block.component_id);
        const pinning = manifest.blocks
            .filter(
                (block) =>
                    !block.pinned && pins.has(block.component_id) && shown.has(block.component_id),
            )
            .map((block) => block.component_id);
        const operations: MutationOperation[] = [
            ...removed.map((id) => ({ op: 'remove' as const, component_id: id })),
            ...pinning.map((id) => ({ op: 'pin' as const, component_id: id })),
        ];

        if (operations.length === 0) {
            take(manifest, local);

            return;
        }

        state = 'sent';

        const answer = await mutate(operations, manifest.revision).catch((error: unknown) => {
            console.warn('Studio: a legacy canvas was not brought to the harness', error);

            return null;
        });

        if (answer) {
            take(answer, local);
        } else {
            state = 'failed';
            later = null;
        }
    };

    return {
        ids: (): string[] => [...shown],
        keep: (id: string) => {
            if (state !== 'taken' && !shown.has(id)) {
                unheld.delete(id);
                shown.add(id);
                onChange([...shown]);
            }
        },
        drop: (id: string) => {
            if (state !== 'taken' && shown.delete(id)) {
                onChange([...shown]);
            }
        },
        pin: (id: string) => {
            pins.add(id);
        },
        unpin: (id: string) => {
            pins.delete(id);
        },
        // The harness refused the `remove` of a card it never had. Before the take, the take makes
        // the card local. After it, a card the taken manifest lacks and no turn drew is made local
        // at once.
        unheld: (id: string) => {
            if (shown.has(id)) {
                return;
            }

            if (state !== 'taken') {
                unheld.add(id);
            } else if (!taken.has(id) && !drawn.has(id)) {
                onLocal({ shown: [], hidden: [id] });
            }
        },
        offer: async (manifest: CompositionManifest): Promise<void> => {
            if (state === 'taken' || state === 'failed') {
                return;
            }

            if (state === 'sent' || state === 'reading') {
                later = newest(manifest);

                return;
            }

            state = 'reading';
            later = manifest;

            const read = await produced.catch((error: unknown) => {
                console.warn('Studio: the cards of a legacy canvas were not read', error);

                return null;
            });
            const offered = later ?? manifest;

            later = null;

            if (!read) {
                state = 'failed';

                return;
            }

            drawn = read;
            await bring(offered);
        },
    };
};

export type LegacyCanvas = ReturnType<typeof createLegacyCanvas>;

/** `localIds` are cards the harness never had, and `removedIds` those of them the user took off.
 *  One state, so a pin taken from a manifest reads the local cards a change in the same render
 *  made. */
export type CardMarks = { pinnedIds: string[]; removedIds: string[]; localIds: string[] };

/** For cards the harness turned out never to have. A card already local keeps whether it shows. The
 *  same object when nothing changes. */
export const withLocalCards = (
    marks: CardMarks,
    shown: readonly string[],
    hidden: readonly string[] = [],
): CardMarks => {
    const local = [...shown, ...hidden].filter((id) => !marks.localIds.includes(id));
    const removed = hidden.filter(
        (id) => !marks.removedIds.includes(id) && !marks.localIds.includes(id),
    );

    return local.length === 0 && removed.length === 0
        ? marks
        : {
              ...marks,
              localIds: [...marks.localIds, ...local],
              removedIds: [...marks.removedIds, ...removed],
          };
};

/** The harness cards' pins come from the manifest (`pins`), and local cards keep theirs. The same
 *  object when they already agree. */
export const withManifestPins = (
    marks: CardMarks,
    pins: readonly string[],
    widgets: readonly { id: string }[],
): CardMarks => {
    const pinnedIds = withHarnessPins(marks.pinnedIds, pins, (id) =>
        isHarnessCard({ widgets, localIds: marks.localIds }, id),
    );

    return pinnedIds === marks.pinnedIds ? marks : { ...marks, pinnedIds };
};
