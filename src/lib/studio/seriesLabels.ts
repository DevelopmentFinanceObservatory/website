/**
 * Legend names for a chart's series. WHO and UN indicators spell the whole query out in every
 * series name, with one value telling them apart. Shown whole, a few of those names leave the plot
 * no room, and truncated they read identically.
 *
 * A label is parts joined by " / ", each with an optional "[key=value, ...]" list. A whole part or
 * entry that every series has at the same position is dropped. Text inside one is never cut, so a
 * name keeps words it shares with its neighbours ("South Sudan", "South Africa"). Display only: the
 * tooltip, the table and the download keep the full name.
 */

type Segment = {
    text: string;
    part: number;
    entry: boolean;
    at: number;
};

// " / " joins parts only outside brackets, square or round, since a unit may contain it ("USD /
// capita").
const parts = (label: string): string[] => {
    const found: string[] = [];
    let depth = 0;
    let start = 0;

    for (let at = 0; at < label.length; at += 1) {
        const char = label[at]!;

        if (char === '[' || char === '(') {
            depth += 1;
        } else if (char === ']' || char === ')') {
            depth -= 1;
        } else if (depth <= 0 && label.startsWith(' / ', at)) {
            found.push(label.slice(start, at));
            start = at + 3;
            at += 2;
        }
    }

    return [...found, label.slice(start)];
};

// Entries are split before a "key=" only, since values contain commas.
const ENTRY_BREAK = /, (?=[^,=[\]]+=)/;

// A part's entries are its last "[...]" group, which may contain a bracketed value. An earlier
// group ("GDP [constant 2015 US$]") is the part's text.
const ENTRIES = /^(.*?) \[((?:[^[\]]|\[[^[\]]*\])*)\]$/;

const segments = (label: string): Segment[] =>
    parts(label).flatMap((text, part) => {
        const match = ENTRIES.exec(text);

        if (!match) {
            return [{ text, part, entry: false, at: 0 }];
        }

        return [
            { text: match[1]!, part, entry: false, at: 0 },
            ...match[2]!
                .split(ENTRY_BREAK)
                .map((text, index) => ({ text, part, entry: true, at: index + 1 })),
        ];
    });

const same = (a: Segment, b: Segment): boolean =>
    a.part === b.part && a.at === b.at && a.entry === b.entry && a.text === b.text;

// Entries stay in their brackets when their part's text stays, and stand alone when it goes.
const rebuild = (kept: Segment[]): string =>
    [...new Set(kept.map((segment) => segment.part))]
        .map((part) => {
            const own = kept.filter((segment) => segment.part === part);
            const head = own.find((segment) => !segment.entry)?.text;
            const entries = own.filter((segment) => segment.entry).map((segment) => segment.text);

            if (!entries.length) {
                return head;
            }

            return head ? `${head} [${entries.join(', ')}]` : entries.join(', ');
        })
        .join(' / ');

export type SplitLabels = {
    names: string[];
    dropped: string[];
};

export const splitLabels = (labels: string[]): SplitLabels => {
    const unchanged = { names: labels, dropped: [] };

    if (labels.length < 2 || labels.some((label) => !label)) {
        return unchanged;
    }

    const split = labels.map(segments);
    const shared = split[0]!.filter((segment) =>
        split.every((other) => other.some((candidate) => same(segment, candidate))),
    );
    const kept = split.map((own) =>
        own.filter((segment) => !shared.some((other) => same(segment, other))),
    );
    const key = /^[^,=]+=/.exec(kept[0]![0]?.text ?? '')?.[0];
    const strip =
        key !== undefined &&
        kept.every((own) => own[0]?.entry === true && own[0].text.startsWith(key));
    const names = kept.map((own) => {
        const name = rebuild(own);

        return strip ? name.slice(key.length) : name;
    });

    if (
        (!shared.length && !strip) ||
        names.some((name) => !name) ||
        new Set(names).size !== new Set(labels).size
    ) {
        return unchanged;
    }

    return {
        names,
        dropped: [
            ...new Set([
                ...shared.map((segment) => segment.text),
                ...(strip ? [key.slice(0, -1).trim()] : []),
            ]),
        ],
    };
};

export const legendLabels = (labels: string[]): string[] => splitLabels(labels).names;
