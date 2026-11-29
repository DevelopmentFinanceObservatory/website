import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import { clampEmbedHeight, embedHeightMessage, isEmbedHeightRequest } from '../embedHeight.ts';
import { embedHostScript } from '../embedScript.ts';

const ORIGIN = 'https://developmentfinance.org';

type Listener = (event: unknown) => void;

// An iframe as the script reads it: its `src`, its window, which records the
// messages posted to it, and its `load` listeners.
const frame = (src: string) => {
    const posted: { data: unknown; targetOrigin: string }[] = [];
    const loads: Listener[] = [];

    return {
        src,
        style: { height: '' },
        contentWindow: {
            postMessage: (data: unknown, targetOrigin: string) =>
                posted.push({ data, targetOrigin }),
        },
        addEventListener: (type: string, listener: Listener) => {
            if (type === 'load') {
                loads.push(listener);
            }
        },
        posted,
        loads,
    };
};

type Frame = ReturnType<typeof frame>;

// A host page holding `frames`, with the script run `runs` times from
// `ORIGIN`. `send` delivers a message to every listener the script added.
const host = (frames: Frame[], { runs = 1 }: { runs?: number } = {}) => {
    const listeners: Listener[] = [];
    const window = {
        addEventListener: (type: string, listener: Listener) => {
            if (type === 'message') {
                listeners.push(listener);
            }
        },
    };
    const document = {
        currentScript: { src: `${ORIGIN}/embed.js` },
        querySelectorAll: (selector: string) => (selector === 'iframe' ? frames : []),
    };
    const context = vm.createContext({ window, document, URL });

    for (let run = 0; run < runs; run += 1) {
        vm.runInContext(embedHostScript(), context);
    }

    return {
        listeners,
        send: (event: { origin: string; source: unknown; data: unknown }) =>
            listeners.forEach((listener) => listener(event)),
    };
};

test('the script asks each embed for its height on start and on load, on the site origin', () => {
    const embed = frame(`${ORIGIN}/embed/Ab3dEf7h`);
    const other = frame('https://video.example/embed/x');

    host([embed, other]);
    embed.loads.forEach((listener) => listener({}));

    assert.equal(embed.posted.length, 2);
    embed.posted.forEach(({ data, targetOrigin }) => {
        assert.ok(isEmbedHeightRequest(data));
        assert.equal(targetOrigin, ORIGIN);
    });
    assert.deepEqual(other.posted, []);
    assert.deepEqual(other.loads, []);
});

for (const [label, height] of [
    ['a height in range', 812.4],
    ['a height below the range', 90],
    ['a height above the range', 4000],
] as const) {
    test(`the sender is resized to ${label}, clamped`, () => {
        const embed = frame(`${ORIGIN}/embed/Ab3dEf7h`);
        const page = host([embed]);

        page.send({
            origin: ORIGIN,
            source: embed.contentWindow,
            data: embedHeightMessage(height),
        });

        assert.equal(embed.style.height, `${clampEmbedHeight(height)}px`);
    });
}

test('only the sending embed of two is resized', () => {
    const first = frame(`${ORIGIN}/embed/Ab3dEf7h`);
    const second = frame(`${ORIGIN}/embed/Zz9yXw8v`);
    const page = host([first, second]);

    page.send({ origin: ORIGIN, source: second.contentWindow, data: embedHeightMessage(900) });

    assert.equal(first.style.height, '');
    assert.equal(second.style.height, `${clampEmbedHeight(900)}px`);
});

test('a script included twice installs one listener and watches each load once', () => {
    const embed = frame(`${ORIGIN}/embed/Ab3dEf7h`);
    const page = host([embed], { runs: 2 });

    assert.equal(page.listeners.length, 1);
    assert.equal(embed.loads.length, 1);
});

for (const [label, message] of [
    [
        'a message from another origin',
        (embed: Frame) => ({
            origin: 'https://evil.example',
            source: embed.contentWindow,
            data: embedHeightMessage(900),
        }),
    ],
    [
        'a message from the site whose source is no iframe on the page',
        () => ({ origin: ORIGIN, source: {}, data: embedHeightMessage(900) }),
    ],
    [
        'a message from a frame on the site outside /embed/',
        (_embed: Frame, studio: Frame) => ({
            origin: ORIGIN,
            source: studio.contentWindow,
            data: embedHeightMessage(900),
        }),
    ],
    [
        'a height that is not finite',
        (embed: Frame) => ({
            origin: ORIGIN,
            source: embed.contentWindow,
            data: embedHeightMessage(Number.POSITIVE_INFINITY),
        }),
    ],
    [
        'a height that is not positive',
        (embed: Frame) => ({
            origin: ORIGIN,
            source: embed.contentWindow,
            data: embedHeightMessage(0),
        }),
    ],
    [
        'a message of another type',
        (embed: Frame) => ({
            origin: ORIGIN,
            source: embed.contentWindow,
            data: { type: 'dfo:embed-foot', height: 900 },
        }),
    ],
] as const) {
    test(`${label} resizes nothing`, () => {
        const embed = frame(`${ORIGIN}/embed/Ab3dEf7h`);
        const studio = frame(`${ORIGIN}/studio`);
        const page = host([embed, studio]);

        page.send(message(embed, studio));

        assert.equal(embed.style.height, '');
        assert.equal(studio.style.height, '');
    });
}
