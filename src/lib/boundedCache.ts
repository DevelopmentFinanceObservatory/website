/** Insertion order is age, so a full map drops what has expired, then its oldest entry. */
export const boundedCache = <Value>(max: number, now: () => number) => {
    const entries = new Map<string, { value: Value; until: number }>();

    return {
        get(key: string): Value | undefined {
            const entry = entries.get(key);

            if (!entry) {
                return undefined;
            }

            if (entry.until <= now()) {
                entries.delete(key);

                return undefined;
            }

            return entry.value;
        },
        set(key: string, value: Value, until: number): void {
            entries.delete(key);

            if (entries.size >= max) {
                for (const [held, entry] of entries) {
                    if (entry.until <= now()) {
                        entries.delete(held);
                    }
                }
            }

            if (entries.size >= max) {
                entries.delete(entries.keys().next().value!);
            }

            entries.set(key, { value, until });
        },
        size: () => entries.size,
    };
};
