// A word as it is compared, since a title may gain a comma after it.
const bare = (word: string) => word.replace(/[,.]$/, '').toLowerCase();

/**
 * For each word of the title `to`, the index of the same word in `from`, or
 * null for one `from` lacks. The words matched keep their order. Null when
 * less than half of either title is shared, since what is left would be a new
 * title with a stray word standing in it.
 */
export const keptWords = (
    from: readonly string[],
    to: readonly string[],
): (number | null)[] | null => {
    // The most words `from` after `i` and `to` after `j` share in order.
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
