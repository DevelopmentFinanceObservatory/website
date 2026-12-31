import type { SavedConversation } from './history.ts';

/** A part of a saved conversation a page changed: the session (SESSION), one entry of a reader's
 *  mark (MARKS), or any other field. */
export type SaveChange = [part: string, entry?: string];

/** A save as the page sends it: the whole document, and which parts of it the page changed. */
export type ConversationSave = SavedConversation & { changed?: SaveChange[] };

/** The most parts one save names. */
export const MAX_SAVE_CHANGES = 10_000;

// The fields that describe one state of the harness session. Messages of one session beside the id
// of another count turns the session never held, so they are written together.
const SESSION = 'session';
const SESSION_FIELDS: readonly string[] = [
    'sessionId',
    'componentRefs',
    'messages',
    'widgets',
    'activity',
    'turnCount',
    'canvas',
    'localIds',
    'owedRemovals',
    'graceIds',
    'graceTurn',
    'withheld',
] satisfies (keyof SavedConversation)[];

// The reader's marks, whose entries stand alone: a map by card id, or a list of cards or card ids.
const MARKS: ReadonlySet<string> = new Set([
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

/** The parts of `next` that differ from `base`, and those of `also`, each once. */
export const changesOf = (
    base: SavedConversation,
    next: SavedConversation,
    also: readonly SaveChange[] = [],
): SaveChange[] => {
    const from: Record<string, unknown> = { ...base };
    const to: Record<string, unknown> = { ...next };
    const stamp = stampOf(next);

    const parts = Object.keys({ ...from, ...to }).flatMap((field): SaveChange[] => {
        const [held, sent] = [from[field], to[field]];

        if (field in stamp || same(held, sent)) return [];
        if (SESSION_FIELDS.includes(field)) return [[SESSION]];
        // An absent map can mean another thing than an empty one.
        if (!MARKS.has(field) || !isObject(held) || !isObject(sent)) return [[field]];

        const [before, after] = [entriesOf(held), entriesOf(sent)];

        return [...new Set([...before.keys(), ...after.keys()])]
            .filter((entry) => !same(before.get(entry), after.get(entry)))
            .map((entry) => [field, entry]);
    });

    return [...new Map([...parts, ...also].map((part) => [JSON.stringify(part), part])).values()];
};

/** `stored` with the `changed` parts of `sent`, so what another page saved in the others stays. */
export const withChanges = (
    stored: SavedConversation,
    sent: SavedConversation,
    changed: readonly SaveChange[],
): SavedConversation => {
    const from: Record<string, unknown> = { ...sent };
    const merged: SavedConversation & Record<string, unknown> = { ...stored };

    for (const [part, changes] of Map.groupBy(changed, ([name]) => name)) {
        const given = from[part];

        if (part === SESSION) {
            for (const field of SESSION_FIELDS) merged[field] = from[field];
        } else if (!isObject(given) || changes.some(([, entry]) => entry === undefined)) {
            merged[part] = given;
        } else {
            const [entries, sentEntries] = [entriesOf(merged[part]), entriesOf(given)];

            for (const [, entry] of changes) {
                if (sentEntries.has(entry!)) entries.set(entry!, sentEntries.get(entry!));
                else entries.delete(entry!);
            }

            merged[part] = Array.isArray(given)
                ? [...entries.values()]
                : Object.fromEntries(entries);
        }
    }

    return { ...merged, ...stampOf(sent) };
};

/** Whether `changed` is absent or a list of at most MAX_SAVE_CHANGES parts. */
export const hasChanges = ({ changed }: { changed?: unknown }): boolean =>
    changed === undefined ||
    (Array.isArray(changed) &&
        changed.length <= MAX_SAVE_CHANGES &&
        changed.every(
            (part) =>
                Array.isArray(part) &&
                (part.length === 1 || (part.length === 2 && MARKS.has(part[0]))) &&
                part.every((name) => typeof name === 'string'),
        ));
