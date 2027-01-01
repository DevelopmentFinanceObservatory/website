import type { SavedConversation } from './history.ts';

export type SaveChange = [part: string, entry?: string];

export type ConversationSave = SavedConversation & { changed?: SaveChange[] };

export const MAX_SAVE_CHANGES = 10_000;

// Messages of one session beside the id of another count turns the session never held, so these are
// written together.
export const SESSION = 'session';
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
] satisfies (keyof SavedConversation)[];

const flat = ({ withheld, ...rest }: SavedConversation) => ({
    ...rest,
    withheldTurns: withheld?.turns ?? [],
    withheldFrom: withheld?.askedFrom ?? {},
});
const unflat = ({
    withheldTurns: turns,
    withheldFrom: askedFrom,
    ...rest
}: ReturnType<typeof flat>): SavedConversation => ({
    ...rest,
    withheld: turns.length > 0 ? { turns, askedFrom } : undefined,
});

// Marks whose entries stand alone, so two pages' changes merge by entry.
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
    'shareMarks',
    'pinnedIds',
    'removedIds',
    'withheldTurns',
    'withheldFrom',
] satisfies (keyof ReturnType<typeof flat>)[]);

const stampOf = ({ id, updatedAt, saveWriter, saveSeq }: SavedConversation) => ({
    id,
    updatedAt,
    saveWriter,
    saveSeq,
});

export const sessionSaveOf = ({
    saveWriter,
    saveSeq,
}: SavedConversation): SavedConversation['sessionSave'] =>
    saveWriter === undefined || saveSeq === undefined ? undefined : [saveWriter, saveSeq];

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

// An undefined member counts as absent, and the order of members does not count, since Postgres
// keeps neither.
const same = (a: unknown, b: unknown): boolean =>
    a === b ||
    (isObject(a) &&
        isObject(b) &&
        Array.isArray(a) === Array.isArray(b) &&
        [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(a[key], b[key])));

const entriesOf = (value: unknown): Map<string, unknown> =>
    new Map(
        Array.isArray(value)
            ? value.map((item) => [
                  isObject(item) ? String(item.id ?? item.shareId) : String(item),
                  item,
              ])
            : Object.entries(value ?? {}),
    );

export const changesOf = (
    base: SavedConversation,
    next: SavedConversation,
    also: readonly SaveChange[] = [],
): SaveChange[] => {
    const from: Record<string, unknown> = flat(base);
    const to: Record<string, unknown> = flat(next);
    const stamp = stampOf(next);

    const parts = Object.keys({ ...from, ...to }).flatMap((field): SaveChange[] => {
        const [held, sent] = [from[field], to[field]];

        if (field in stamp || same(held, sent)) return [];
        if (SESSION_FIELDS.includes(field)) return [[SESSION]];
        if (!MARKS.has(field) || !isObject(held) || !isObject(sent)) return [[field]];

        const [before, after] = [entriesOf(held), entriesOf(sent)];

        return [...new Set([...before.keys(), ...after.keys()])]
            .filter((entry) => !same(before.get(entry), after.get(entry)))
            .map((entry) => [field, entry]);
    });

    return [...new Map([...parts, ...also].map((part) => [JSON.stringify(part), part])).values()];
};

/**
 * The session part is written only over the one the page opened or one the page wrote. Otherwise
 * another page's stays, and `behind` is true.
 */
export const withChanges = (
    stored: SavedConversation,
    sent: SavedConversation,
    changed: readonly SaveChange[],
): { saved: SavedConversation; behind: boolean } => {
    const from: Record<string, unknown> = flat(sent);
    const merged: ReturnType<typeof flat> & Record<string, unknown> = flat(stored);
    const last = stored.sessionSave;
    const current =
        same(last, sent.sessionSave) || (last !== undefined && last[0] === sent.saveWriter);
    let behind = false;

    for (const [part, changes] of Map.groupBy(changed, ([name]) => name)) {
        const given = from[part];

        if (part === SESSION) {
            behind = !current;

            if (behind) continue;

            for (const field of SESSION_FIELDS) merged[field] = from[field];

            merged.sessionSave = sessionSaveOf(sent);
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

    return { saved: { ...unflat(merged), ...stampOf(sent) }, behind };
};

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
