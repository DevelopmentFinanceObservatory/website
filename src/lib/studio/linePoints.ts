/** The points with a value and both neighbours missing, which no line segment draws, so the chart
 *  gives them a dot. The ends count the far side as missing. */
export const lonePoints = (values: readonly (number | null)[]): boolean[] =>
    values.map(
        (value, index) => value != null && values[index - 1] == null && values[index + 1] == null,
    );
