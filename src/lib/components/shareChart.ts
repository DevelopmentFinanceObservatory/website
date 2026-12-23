import { asRecord } from '../asRecord.ts';
import type { TextWidget, Widget } from '../chat/widgets.ts';
import type { LiveFactSummary } from '../studio/liveBackend.ts';
import { faceCaveatsOf, widgetFromLiveCard } from '../studio/liveCards.ts';
import { widgetTitle } from '../studio/widgetTitle.ts';
import {
    type Component,
    type ComponentBackend,
    ComponentError,
    type DrawnKind,
    hasDrawing,
    isDrawn,
    isWithdrawal,
    logDrawingFailure,
    READ_TIMEOUT_MS,
    readComponent,
    refusal,
    send,
    text,
} from './client.ts';
import { everyInThrees } from './everyInThrees.ts';
import { COMPONENT_ID, componentDrawingPath } from './paths.ts';

/** The Studio card a shared component draws. */
export type SharedWidget = Exclude<Widget, TextWidget>;

// The type the drawing of each kind of data component names.
const DRAWN_TYPES: Record<DrawnKind, string> = {
    line: 'line_chart',
    bar: 'bar_chart',
    table: 'table',
    key_number: 'stat_card',
};

/**
 * The card a component's first-party drawing draws, as Studio draws a live card
 * (`widgetFromLiveCard`), or null for a drawing of another component, revision or kind, and for one
 * that resolves none.
 */
export const shareChartOf = (
    id: string,
    revision: number,
    kind: unknown,
    value: unknown,
): SharedWidget | null => {
    const chart = asRecord(value);
    const drawing = asRecord(chart?.resolved_payload);
    const facts = asRecord(chart?.fact_summary);

    if (
        !isDrawn(kind) ||
        drawing?.component_id !== id ||
        drawing.revision !== revision ||
        asRecord(drawing.component)?.type !== DRAWN_TYPES[kind] ||
        !Array.isArray(facts?.series)
    ) {
        return null;
    }

    // The drawing says what the card is, so the one it fills can be of any kind.
    const drawn = widgetFromLiveCard(
        { kind: 'table', id, title: '', columns: [], rows: [] },
        {
            component_id: id,
            revision,
            payload: drawing,
            fact_summary: facts as LiveFactSummary,
        },
    );

    if (!drawn || drawn.kind === 'text') return null;
    if (widgetTitle(drawn)) return drawn;

    // A drawing with no title takes its first series' name, as a card Studio creates does.
    const title = text(asRecord(facts.series[0])?.label) ?? '';

    return drawn.kind === 'key_number' ? { ...drawn, label: title } : { ...drawn, title };
};

/** The codes of the warnings in the provenance of `drawing` whose text `chart` states on its face. */
const codesOnFace = (chart: SharedWidget, drawing: unknown): ReadonlySet<string> => {
    const warnings = asRecord(asRecord(drawing)?.provenance)?.warnings;
    const face = new Set(faceCaveatsOf(chart.info));

    return new Set(
        (Array.isArray(warnings) ? warnings : []).flatMap((entry) => {
            const warning = asRecord(entry);
            const code = text(warning?.code);
            const detail = text(warning?.detail);

            return code !== null && detail !== null && face.has(detail) ? [code] : [];
        }),
    );
};

/** A component's card, and the codes of the warnings it states on its face (`codesOnFace`). */
type DrawnChart = { chart: SharedWidget; onFace: ReadonlySet<string> };

type DrawnCard = Pick<
    Component,
    'id' | 'revision' | 'kind' | 'selection' | 'drawnVersion' | 'since'
>;

/** Whether `card`'s drawing was not read although dfo-apis makes one for it. */
export const drawingUnread = (card: Pick<Component, 'kind' | 'selection' | 'chart'>): boolean =>
    card.chart === null && hasDrawing(card);

// Whether `signal` ended a read for any cause but its time: the reader left, or another card had
// already failed (`everyInThrees`).
const calledOff = (signal: AbortSignal | undefined): boolean =>
    signal?.aborted === true && asRecord(signal.reason)?.name !== 'TimeoutError';

/**
 * The card a line, bar, table or key number draws, from the first-party
 * `GET /internal/presentation/components/{id}/drawing`. `backend.fetch` must
 * carry the site's proof (`apisFirstPartyFetch`). The route honours the
 * visitor `token`, so an owner reads an unpublished card. A card with a
 * `since` is read as it is now and names no revision, which draws the version
 * it shows: `?revision=N` draws the one that revision recorded, older once the
 * card has refreshed. A card saved in a page's slot has no `since` and names
 * its revision. `withdrawn` when dfo-apis refuses the drawing because the card
 * or its data was withdrawn (`isWithdrawal`). Null for a card with no drawing,
 * on any other refusal, and for a drawing of another card, revision or version
 * than `card` shows. A read that yields no card logs its status and code,
 * unless `backend.signal` called it off before its time ran out.
 */
export const readComponentChart = async (
    backend: ComponentBackend,
    card: DrawnCard,
    token?: string,
): Promise<DrawnChart | 'withdrawn' | null> => {
    if (!hasDrawing(card) || !COMPONENT_ID.test(card.id)) return null;

    // A slot saved with the page has no `since`. Any other drawn card has one.
    const query = card.since === null ? `?revision=${card.revision}` : '';

    try {
        const res = await send(backend, `${componentDrawingPath(card.id)}${query}`, {}, token);

        if (!res.ok) throw await refusal(res);

        const body = asRecord(await res.json().catch(() => null));

        if (body?.id !== card.id || body.revision !== card.revision) {
            throw new ComponentError('backend_invalid', res.status);
        }

        // The card refreshed between its read and this one, so its rows are of another version.
        if (text(asRecord(body.drawn_on)?.version) !== card.drawnVersion) {
            throw new ComponentError('drawn_version_changed', res.status);
        }

        const drawing = asRecord(asRecord(body.payload)?.chart);
        const chart = shareChartOf(card.id, card.revision, card.kind, drawing);

        if (!chart) throw new ComponentError('backend_invalid', res.status);

        return { chart, onFace: codesOnFace(chart, drawing?.resolved_payload) };
    } catch (error) {
        if (!calledOff(backend.signal)) logDrawingFailure(card.id, error);

        return isWithdrawal(error) ? 'withdrawn' : null;
    }
};

/** Whether dfo-apis draws every one of `cards` for this site to show. A card's `intent` says it has
 *  a drawing, which dfo-apis can still refuse or answer without its chart. */
export const everyCardDraws = (
    backend: ComponentBackend,
    cards: readonly Component[],
): Promise<boolean> =>
    everyInThrees(cards, backend.signal, async (card, _, signal) => {
        const drawn = await readComponentChart({ ...backend, signal }, card);

        return drawn !== null && drawn !== 'withdrawn';
    });

/** `component` and its expanded items with the card each data component draws
 *  (`readComponentChart`), and without the warnings that card states on its
 *  face, read three at a time. A drawing not read within
 *  READ_TIMEOUT_MS of the first is null, as a failed read is, and one line logs
 *  how many were never asked for. A withdrawn item becomes its id, as an item
 *  dfo-apis does not serve is, so nothing read of it earlier is shown. Null
 *  when `component` itself is withdrawn. */
export const withCharts = async (
    backend: ComponentBackend,
    component: Component,
    token?: string,
): Promise<Component | null> => {
    const cards = [component, ...component.items].filter(
        (card): card is Component => typeof card !== 'string' && hasDrawing(card),
    );
    const charts = new Map<Component, DrawnChart | 'withdrawn' | null>();
    const deadline = AbortSignal.timeout(READ_TIMEOUT_MS);

    await everyInThrees(
        cards,
        backend.signal ? AbortSignal.any([deadline, backend.signal]) : deadline,
        async (card, _, signal) => {
            charts.set(card, await readComponentChart({ ...backend, signal }, card, token));

            return true;
        },
    );

    if (charts.size < cards.length) {
        console.error('component drawings skipped at the deadline', {
            component: component.id,
            skipped: cards.length - charts.size,
        });
    }

    const drawn = (card: Component): Component | null => {
        const read = charts.get(card) ?? null;

        if (read === 'withdrawn') return null;
        if (read === null) return { ...card, chart: null };

        return {
            ...card,
            chart: read.chart,
            warnings: card.warnings.filter(({ code }) => !read.onFace.has(code)),
        };
    };
    const shown = drawn(component);

    return (
        shown && {
            ...shown,
            items: component.items.map((item) =>
                typeof item === 'string' ? item : (drawn(item) ?? item.id),
            ),
        }
    );
};

// How long the reads of `withdrawnOf` may take together.
const WITHDRAWN_CHECK_MS = 10_000;

// What was withdrawn of page `component`, shown as `shown`: the items (`items`), and whether they
// are every data card it shows (`every`). Notes do not count. dfo-apis serves a card it cannot show
// as its id, whatever the cause, so only that card's own refusal tells, and a read with no verdict
// counts as a card that stands, one not done in WITHDRAWN_CHECK_MS included. Without `all` the reads
// end at the first that does.
const withdrawnOf = async (
    backend: ComponentBackend,
    component: Component,
    shown: Component,
    { all }: { all: boolean },
): Promise<{ items: string[]; every: boolean }> => {
    const items: string[] = [];

    if (component.kind !== 'page') return { items, every: false };

    const ids = shown.items.flatMap((id, index) =>
        typeof id === 'string'
            ? // Served whole, and made an id by `withCharts` for its withdrawn drawing.
              [{ id, drawingGone: typeof component.items[index] !== 'string' }]
            : [],
    );
    let stands = shown.items.some((item) => typeof item !== 'string' && item.kind !== 'note');
    const deadline = AbortSignal.timeout(WITHDRAWN_CHECK_MS);
    const asked = await everyInThrees(
        ids,
        backend.signal ? AbortSignal.any([deadline, backend.signal]) : deadline,
        async ({ id, drawingGone }, _, signal) => {
            try {
                if (!drawingGone) {
                    const read = await readComponent({ ...backend, signal }, id, {
                        throwWithdrawn: true,
                    });

                    if (read?.component.kind === 'note') return true;

                    stands = true;

                    return all;
                }
            } catch (error) {
                if (!isWithdrawal(error)) {
                    if (!calledOff(signal)) {
                        console.error('component_item_unavailable', {
                            component: id,
                            code: error instanceof ComponentError ? error.code : String(error),
                        });
                    }

                    stands = true;

                    return all;
                }
            }

            items.push(id);

            return true;
        },
    );

    return { items, every: asked && !stands && items.length > 0 };
};

/**
 * Published component `id` with its charts, `withdrawn` when dfo-apis says it or its data was
 * taken back (`isWithdrawal`), or null when it is missing, private, or past its keeping. Any other
 * failed read throws. `drawings` is the backend `withCharts` reads. Without `expand` a page's items
 * are ids, and none of their charts is read. With `byCards` a page is withdrawn when
 * every data card it shows is, and else names the withdrawn ones (`withdrawnItems`).
 */
export const readSharedComponent = async (
    backend: ComponentBackend,
    drawings: ComponentBackend,
    id: string,
    { expand = true, byCards = false }: { expand?: boolean; byCards?: boolean } = {},
): Promise<Component | 'withdrawn' | null> => {
    try {
        const found = await readComponent(backend, id, { expand, throwWithdrawn: true });

        if (!found?.component.published) return null;

        const shown = await withCharts(drawings, found.component);

        if (!shown) return 'withdrawn';
        if (!byCards) return shown;

        const { items, every } = await withdrawnOf(backend, found.component, shown, {
            all: expand,
        });

        return every ? 'withdrawn' : { ...shown, withdrawnItems: items };
    } catch (error) {
        if (isWithdrawal(error)) return 'withdrawn';
        if (error instanceof ComponentError && error.status === 410) return null;

        throw error;
    }
};
