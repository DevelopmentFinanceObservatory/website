/**
 * The emergency switch: with API_KEYS_ENABLED `false`, `0`, `off` or `no`, keys are stripped and
 * every call is treated as anonymous. Kept apart from `forward` so src/instrumentation.ts can read
 * it without loading the proxy and its database pools.
 */
export const keysEnabled = (): boolean =>
    !['false', '0', 'off', 'no'].includes(process.env.API_KEYS_ENABLED?.trim().toLowerCase() ?? '');
