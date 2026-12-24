/**
 * Legend names for a chart's series (QA-57).
 *
 * WHO and UN indicators arrive with the whole query spelled out in every
 * series name — the same indicator sentence, the same dimension keys, the
 * same country, over and over, with one value in the middle telling them
 * apart. Rendered as-is, four of those fill a card and leave the plot no
 * room; truncated as-is, four of them read identically.
 *
 * A label is built from parts joined by " / ", each with an optional
 * "[key=value, ...]" list. A whole part or a whole entry that every series
 * holds at the same position is dropped. Text inside a part or an entry is never cut, so a name
 * keeps words it shares with its neighbours ("South Sudan", "South Africa").
 * Display only: the tooltip, the table and the download keep the name the
 * data came with, and the legend carries the full text in its `title`.
 */

type Segment = {
    text: string;
    /** Which " / " part of the label the segment came from. */
    part: number;
    /** A "[...]" entry, as opposed to the part's own text. */
    entry: boolean;
    /** Its place among the part's segments. */
    at: number;
};

// " / " joins parts only outside brackets, square or round: a value or a unit
// may hold it ("USD / capita").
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

// Entries are split before a "key=" only, since values hold commas.
const ENTRY_BREAK = /, (?=[^,=[\]]+=)/;

// A part's entries are its last "[...]" group, which may hold a bracketed
// value. An earlier group ("GDP [constant 2015 US$]") is the part's own text.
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

// The kept segments put back in the label's own shape: entries stay in their
// brackets when their part's text stays, and stand alone when it goes.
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

/** Labels split into what they all share and what tells them apart. */
export type SplitLabels = {
    /** Each label without the shared parts, in input order. */
    names: string[];
    /** Every part, entry and entry key taken out of the names, in the first
     *  label's order, so a caller can say it elsewhere. */
    dropped: string[];
};

/**
 * `labels` split into what they all share and what tells them apart. When
 * nothing can be dropped without losing what tells them apart, the names are
 * the labels unchanged and nothing is dropped.
 */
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
    // A key every remaining name starts with says nothing about which is which.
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

/**
 * `labels` with what they all share removed, or the labels unchanged when
 * nothing can be dropped without losing what tells them apart.
 */
export const legendLabels = (labels: string[]): string[] => splitLabels(labels).names;
