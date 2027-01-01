const BREAKS = /(?<=[/._])|(?<=[a-z])(?=[A-Z])/;

/** An id cut where it may wrap: "fixedCapitalConsumptionBasis" gives four words. */
export const idPieces = (text: string): string[] => text.split(BREAKS);
