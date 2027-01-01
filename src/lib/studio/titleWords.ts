// A title may gain a comma after a word.
const bare = (word: string) => word.replace(/[,.]$/, '').toLowerCase();

/**
 * Null when less than half of either title is shared: what is left would be a new title with a
 * stray word in it.
 */
export const keptWords = (
    from: readonly string[],
    to: readonly string[],
): (number | null)[] | null => {
    const most = Array.from({ length: from.length + 1 }, () =>
        new Array<number>(to.length + 1).fill(0),
    );
    const same = (i: number, j: number) => bare(from[i]) === bare(to[j]);

    for (let i = from.length - 1; i >= 0; i -= 1) {
        for (let j = to.length - 1; j >= 0; j -= 1) {
            most[i][j] = same(i, j)
                ? 1 + most[i + 1][j + 1]
                : Math.max(most[i + 1][j], most[i][j + 1]);
        }
    }

    if (most[0][0] * 2 < Math.max(from.length, to.length, 1)) return null;

    const kept = to.map((): number | null => null);
    let i = 0;
    let j = 0;

    while (i < from.length && j < to.length) {
        if (same(i, j)) {
            kept[j] = i;
            i += 1;
            j += 1;
        } else if (most[i + 1][j] >= most[i][j + 1]) {
            i += 1;
        } else {
            j += 1;
        }
    }

    return kept;
};
