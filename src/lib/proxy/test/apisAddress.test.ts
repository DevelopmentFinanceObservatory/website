/** `apisAddress.ts`: the dfo-apis address settings a production server refuses to start with. */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

import { apisAddressProblem } from '../apisAddress.ts';

const PUBLIC = {
    APIS_PUBLIC_ADDRESS: 'true',
    DFO_CALLER_PRINCIPAL: 'secret',
    CALLER_HMAC_KEY: 'key',
};

for (const [label, env, names] of [
    ['nothing set', {}, null],
    ['the public address with the caller settings', PUBLIC, null],
    ['no principal', { ...PUBLIC, DFO_CALLER_PRINCIPAL: ' ' }, /DFO_CALLER_PRINCIPAL/],
    ['no caller key', { ...PUBLIC, CALLER_HMAC_KEY: '' }, /CALLER_HMAC_KEY/],
    ['malformed hops', { ...PUBLIC, TRUSTED_PROXY_HOPS: 'x' }, /TRUSTED_PROXY_HOPS/],
    ['no caller settings off the public address', { APIS_PUBLIC_ADDRESS: 'false' }, null],
    ['an Access id alone', { APIS_ACCESS_CLIENT_ID: 'id' }, /APIS_ACCESS_CLIENT_SECRET/],
    ['an Access secret alone', { APIS_ACCESS_CLIENT_SECRET: 's' }, /APIS_ACCESS_CLIENT_ID/],
    [
        'the whole Access credential',
        { APIS_ACCESS_CLIENT_ID: 'id', APIS_ACCESS_CLIENT_SECRET: 's' },
        null,
    ],
] as [string, Record<string, string>, RegExp | null][]) {
    test(`apisAddressProblem: ${label} ${names ? 'is refused' : 'starts'}`, () => {
        const problem = apisAddressProblem(env);

        if (names) {
            assert.match(problem ?? '', names);
        } else {
            assert.equal(problem, null);
        }
    });
}

test('a production server refuses to start at the public address without the caller settings', async (t) => {
    const env = { ...process.env };
    t.after(() => {
        process.env = env;
    });
    // Sentry's Next build does not load outside Next.
    const hook = registerHooks({
        resolve: (specifier, context, nextResolve) =>
            /^(?:@sentry\/nextjs|\.\.\/sentry\.server\.config)$/.test(specifier)
                ? {
                      url: 'data:text/javascript,export const captureRequestError = () => {};',
                      shortCircuit: true,
                  }
                : nextResolve(specifier, context),
    });
    t.after(() => hook.deregister());
    process.env = {
        ...env,
        NEXT_RUNTIME: 'nodejs',
        NODE_ENV: 'production',
        SEARCH_API_BASE: 'https://apis.test',
        APIS_PUBLIC_ADDRESS: 'true',
        DFO_CALLER_PRINCIPAL: '',
        CALLER_HMAC_KEY: 'key',
    };

    const { register } = await import('../../../instrumentation.ts');

    await assert.rejects(register(), /DFO_CALLER_PRINCIPAL is unset/);
});
