/**
 * `layout/flag.ts`: the docs layout a request renders under DOCS_FUMADOCS and
 * the `docs_layout` cookie, and the redirect that takes the `docs` parameter
 * off a docs page and into the cookie.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { docsFlagOf, docsLayoutFor, docsLayoutRedirect } from '../layout/flag.ts';

test('DOCS_FUMADOCS is off unless set to on or preview', () => {
    assert.deepEqual(
        [undefined, '', 'true', '1', 'yes', 'other', 'on', ' ON ', 'preview', 'Preview'].map(
            docsFlagOf,
        ),
        ['off', 'off', 'off', 'off', 'off', 'off', 'on', 'on', 'preview', 'preview'],
    );
});

test('off ignores the cookie; preview and on take it, and otherwise differ in default', () => {
    for (const [flag, cookie, layout] of [
        ['off', undefined, 'classic'],
        ['off', 'fumadocs', 'classic'],
        ['preview', undefined, 'classic'],
        ['preview', 'fumadocs', 'fumadocs'],
        ['preview', 'other', 'classic'],
        ['on', undefined, 'fumadocs'],
        ['on', 'classic', 'classic'],
        ['on', 'other', 'fumadocs'],
    ] as const) {
        assert.equal(docsLayoutFor(flag, cookie), layout, `${flag} ${cookie}`);
    }
});

const cookie = (value: 'fumadocs' | 'classic', secure = true) => ({
    name: 'docs_layout',
    value,
    path: '/docs',
    sameSite: 'lax',
    secure,
});

test('a docs page sheds the parameter, keeps the others in order, and sets the cookie', () => {
    for (const [path, search, location, set] of [
        ['/docs', '?docs=fumadocs', '/docs', cookie('fumadocs')],
        [
            '/docs/mcp/connect',
            '?a=1&docs=classic&b=2',
            '/docs/mcp/connect?a=1&b=2',
            cookie('classic'),
        ],
        // The last value wins, and every copy goes.
        ['/docs', '?docs=classic&docs=fumadocs', '/docs', cookie('fumadocs')],
        ['/docs', '?docs=FumaDocs', '/docs', cookie('fumadocs')],
        // Any other value goes too and leaves the cookie as it is.
        ['/docs/build', '?docs=bogus&q=y', '/docs/build?q=y', null],
    ] as const) {
        assert.deepEqual(
            docsLayoutRedirect(path, search, { secure: true }),
            { location, cookie: set },
            `${path}${search}`,
        );
    }

    assert.deepEqual(
        docsLayoutRedirect('/docs', '?docs=fumadocs', { secure: false })?.cookie,
        cookie('fumadocs', false),
    );
});

test('no redirect without the parameter or off the docs pages', () => {
    for (const [path, search] of [
        ['/docs', ''],
        ['/docs/mcp', '?q=x'],
        ['/docsy', '?docs=fumadocs'],
        ['/', '?docs=fumadocs'],
        ['/studio', '?docs=fumadocs'],
    ] as const) {
        assert.equal(docsLayoutRedirect(path, search, { secure: true }), null, `${path}${search}`);
    }
});
