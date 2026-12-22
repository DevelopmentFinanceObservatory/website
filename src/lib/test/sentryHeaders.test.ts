/**
 * API keys and the values a database error quotes never reach Sentry. An error and a sampled transaction from a
 * keyed request go through the site's Sentry options under the Node and the
 * Edge SDK (fixtures/sentryEmit.ts), and neither a key nor the
 * probe value may appear in any event or span. Each runtime runs in its own process, since Sentry is global.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const FIXTURE = fileURLToPath(new URL('./fixtures/sentryEmit.ts', import.meta.url));
const BEARER = 'dfo_k_probeBearerKey0000000000000000';
const ALIAS = 'dfo_k_probeAliasKey00000000000000000';
const VALUE = 'ana@example.org';

type Envelope = [Record<string, unknown>, [{ type?: string }, unknown][]];

const emit = (conditions: string[], defaults = false): { raw: string; types: string[] } => {
    const raw = execFileSync(process.execPath, ['--no-warnings', ...conditions, FIXTURE], {
        env: {
            ...process.env,
            PROBE_BEARER: BEARER,
            PROBE_ALIAS: ALIAS,
            PROBE_VALUE: VALUE,
            SENTRY_EMIT_DEFAULTS: defaults ? '1' : '0',
        },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
    });
    const envelopes = JSON.parse(raw) as Envelope[];

    return { raw, types: envelopes.flatMap(([, items]) => items.map(([h]) => h.type ?? '')) };
};

const RUNTIMES = [
    { name: 'Node', conditions: [] },
    { name: 'Edge', conditions: ['--conditions=edge-light'] },
];

for (const { name, conditions } of RUNTIMES) {
    test(`${name}: no key and no stored value reaches an error or a transaction`, () => {
        const { raw, types } = emit(conditions);

        assert.ok(types.includes('event'), `an error event was sent: ${types.join(', ')}`);
        assert.ok(types.includes('transaction'), `a transaction was sent: ${types.join(', ')}`);
        assert.doesNotMatch(raw, /dfo_/);
        assert.ok(!raw.includes(VALUE), 'the failed query is sent without its params');
        assert.match(raw, /DatabaseError code 23505 table \\"user\\"/);
        assert.equal(
            raw.match(/"value":"mail not sent: [^"]*SMTP 554/g)?.length,
            2,
            'a refusal of each kind of mail is sent by its code',
        );
        assert.match(raw, /"value":"probe error"/, 'another error keeps its message');
        assert.match(raw, /sentry-probe\/1/, 'the user agent is kept');
    });

    test(`${name}: the probe sees the key and the value under Sentry's defaults`, () => {
        // Without this, a probe that stopped carrying headers would pass the
        // test above for the wrong reason.
        const { raw } = emit(conditions, true);

        assert.match(raw, /dfo_k_probe/);
        assert.ok(raw.includes(VALUE));
    });
}
