/** The harness refuses a longer text on `/interrupt` with 422 `string_too_long`. */
export const INTERRUPT_TEXT_MAX = 16_000;

export const INTERRUPT_COUNT_WITHIN = 1_000;

const COUNT_FROM = INTERRUPT_TEXT_MAX - INTERRUPT_COUNT_WITHIN;

export type InterruptTextCount = {
    /** Counted as the harness counts them, in code points. */
    count: number;
    show: boolean;
    over: boolean;
};

export const interruptTextCount = (text: string): InterruptTextCount => {
    // Code points are never more than UTF-16 units, so a shorter string needs no spread.
    const count = text.length < COUNT_FROM ? text.length : [...text].length;

    return {
        count,
        show: count >= COUNT_FROM,
        over: count > INTERRUPT_TEXT_MAX,
    };
};

export const TEXT_TOO_LONG_MESSAGE = `That text is over ${INTERRUPT_TEXT_MAX.toLocaleString('en-GB')} characters. Shorten it and send it again.`;

const WORDS_FIELDS = ['payload', 'text'];

/**
 * FastAPI's `detail` is a list of `{ type, loc, msg }` entries; `loc` runs from `body` down to the
 * field.
 */
export const isTextTooLong = (status: number, body: unknown): boolean => {
    const detail = (body as { detail?: unknown } | null)?.detail;

    return (
        status === 422 &&
        Array.isArray(detail) &&
        detail.some((entry) => {
            const { type, loc } = (entry ?? {}) as { type?: unknown; loc?: unknown };

            return (
                type === 'string_too_long' &&
                Array.isArray(loc) &&
                WORDS_FIELDS.includes(String(loc.at(-1)))
            );
        })
    );
};
