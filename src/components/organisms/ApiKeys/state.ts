/** Dates are ISO strings, since they travel as JSON. */
export type KeyView = {
    id: string;
    name: string | null;
    start: string | null;
    // Null for a key made before they were kept.
    tail: string | null;
    createdAt: string;
    lastRequest: string | null;
    // Null when the key has no cap. The count alone is null when it cannot be read.
    dailyCap: number | null;
    capUsedToday: number | null;
};

/** `usedToday` is null when the count cannot be read. */
export type ApiKeysData = {
    user: { name: string; email: string };
    quota: { rateLimit: number; dailyLimit: number; usedToday: number | null };
    keys: KeyView[];
    maxKeys: number;
    // False while the emergency switch (API_KEYS_ENABLED) is off.
    keysEnabled: boolean;
};

/** The new key, once, or why there is none. */
export type KeyIssued = { key: string } | { error: string };

/** Null when the key was deleted. */
export type KeyRemoved = { error: string | null };
