import { callerConfig } from './caller.ts';

type Env = Record<string, string | undefined>;

const isSet = (value: string | undefined): boolean => Boolean(value?.trim());

/**
 * What stops the site from calling dfo-apis as `env` sets it, or null.
 *
 * At the public address (`APIS_PUBLIC_ADDRESS`) dfo-apis knows a visitor only
 * by the caller the site names, so without the caller settings every visitor
 * would share the allowance of the site's own address. With one half of the
 * Cloudflare Access credential apisAuth.ts sends neither, and Access refuses
 * every call.
 */
export const apisAddressProblem = (env: Env): string | null => {
    if (isSet(env.APIS_ACCESS_CLIENT_ID) !== isSet(env.APIS_ACCESS_CLIENT_SECRET)) {
        return 'Set both APIS_ACCESS_CLIENT_ID and APIS_ACCESS_CLIENT_SECRET, or neither.';
    }

    if (env.APIS_PUBLIC_ADDRESS !== 'true') {
        return null;
    }

    const config = callerConfig(env);

    if ('problem' in config) {
        return `APIS_PUBLIC_ADDRESS is on and ${config.problem}.`;
    }

    return isSet(env.DFO_CALLER_PRINCIPAL)
        ? null
        : 'APIS_PUBLIC_ADDRESS is on and DFO_CALLER_PRINCIPAL is unset.';
};
