/** How far a version's build has come: the rows written against the estimate. */
export type OperationProgress = {
    rows_written: number;
    estimate_rows: number;
};

const rowCount = new Intl.NumberFormat('en-US');

/** "1,234 of 2,500,000 rows written" for the download button's label while a
 *  version is built. */
export const operationProgressText = (progress: OperationProgress): string =>
    `${rowCount.format(progress.rows_written)} of ${rowCount.format(progress.estimate_rows)} rows written`;
