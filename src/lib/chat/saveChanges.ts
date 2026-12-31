import type { SavedConversation } from './history.ts';

/** A part of a saved conversation a page changed: a field, or one entry of a field that holds
 *  entries (ENTRY_FIELDS). */
export type SaveChange = [field: string, entry?: string];

/** A save as the page sends it: the whole document, and which parts of it the page changed. */
export type ConversationSave = SavedConversation & { changed?: SaveChange[] };

// The fields whose entries stand alone: a map by card id, or a list of cards or card ids.
const ENTRY_FIELDS: ReadonlySet<string> = new Set([
    'views',
    'ratios',
    'pitches',
    'shownRows',
    'titles',
    'notes',
    'layout',
    'pads',
    'mine',
    'textCards',
    'pinnedIds',
    'removedIds',
    'localIds',
] satisfies (keyof SavedConversation)[]);

// What every save sets.
const stampOf = ({ id, updatedAt, saveWriter, saveSeq }: SavedConversation) => ({
    id,
    updatedAt,
    saveWriter,
    saveSeq,
});

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

// Whether two JSON values are equal. A member that is undefined counts as absent, and the order of
// members does not count, since Postgres keeps neither.
const same = (a: unknown, b: unknown): boolean =>
    a === b ||
    (isObject(a) &&
        isObject(b) &&
        Array.isArray(a) === Array.isArray(b) &&
        [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(a[key], b[key])));

const entriesOf = (value: unknown): Map<string, unknown> =>
    new Map(
        Array.isArray(value)
            ? value.map((item) => [isObject(item) ? String(item.id) : String(item), item])
            : Object.entries(value ?? {}),
    );

/** The parts of `next` that differ from `base`. */
export const changesOf = (base: SavedConversation, next: SavedConversation): SaveChange[] => {
    const [from, to] = [base, next].map((saved): Record<string, unknown> => ({ ...saved }));
    const stamp = stampOf(next);

    return [...new Set([...Object.keys(from!), ...Object.keys(to!)])].flatMap(
        (field): SaveChange[] => {
            if (field in stamp || same(from![field], to![field])) return [];
            if (!ENTRY_FIELDS.has(field)) return [[field]];

            const [held, sent] = [entriesOf(from![field]), entriesOf(to![field])];

            return [...new Set([...held.keys(), ...sent.keys()])]
                .filter((entry) => !same(held.get(entry), sent.get(entry)))
                .map((entry) => [field, entry]);
        },
    );
};

/** `stored` with the `changed` parts of `sent`, so what another page saved in the others stays. */
export const withChanges = (
    stored: SavedConversation,
    sent: SavedConversation,
    changed: readonly SaveChange[],
): SavedConversation => {
    const from: Record<string, unknown> = { ...sent };
    const merged: SavedConversation & Record<string, unknown> = { ...stored };

    for (const [field, entry] of changed) {
        if (entry === undefined) {
            merged[field] = from[field];
            continue;
        }

        const entries = entriesOf(merged[field]);
        const value = entriesOf(from[field]).get(entry);

        if (value === undefined) entries.delete(entry);
        else entries.set(entry, value);

        merged[field] = Array.isArray(from[field] ?? merged[field])
            ? [...entries.values()]
            : Object.fromEntries(entries);
    }

    return { ...merged, ...stampOf(sent) };
};

/** Whether `changed` is absent or a list of parts. */
export const hasChanges = ({ changed }: { changed?: unknown }): boolean =>
    changed === undefined ||
    (Array.isArray(changed) &&
        changed.every(
            (part) =>
                Array.isArray(part) &&
                (part.length === 1 || (part.length === 2 && ENTRY_FIELDS.has(part[0]))) &&
                part.every((name) => typeof name === 'string'),
        ));
