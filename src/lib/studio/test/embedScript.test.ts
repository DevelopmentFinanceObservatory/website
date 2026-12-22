import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import {
    clampEmbedHeight,
    embedCodeHeight,
    embedHeightMessage,
    isEmbedHeightRequest,
} from '../embedHeight.ts';
import { embedHostScript } from '../embedScript.ts';

const ORIGIN = 'https://developmentfinance.org';

type Listener = (event: unknown) => void;

// An iframe as the script reads it: its `src`, its `height` attribute, its
// window, which records the messages posted to it (or throws with `throws`),
// and its `load` listeners.
const frame = (
    src: string,
    { height = null, throws = false }: { height?: string | null; throws?: boolean } = {},
) => {
    const posted: { data: unknown; targetOrigin: string }[] = [];
    const loads: Listener[] = [];

    return {
        src,
        style: { height: '' },
        getAttribute: (name: string) => (name === 'height' ? height : null),
        contentWindow: {
            postMessage: (data: unknown, targetOrigin: string) => {
                if (throws) {
                    throw new Error('postMessage failed');
                }

                posted.push({ data, targetOrigin });
            },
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

// A host page holding `frames`, with the script run `runs` times from `src`,
// its tag carrying `dataOrigin` in `data-origin` when given. A run that
// throws is caught. `send` delivers a message to every listener the script
// added, and `run` runs the script once more.
const host = (
    frames: Frame[],
    {
        runs = 1,
        src = `${ORIGIN}/embed.js`,
        dataOrigin = null,
    }: { runs?: number; src?: string; dataOrigin?: string | null } = {},
) => {
    const listeners: Listener[] = [];
    const window = {
        addEventListener: (type: string, listener: Listener) => {
            if (type === 'message') {
                listeners.push(listener);
            }
        },
    };
    const document = {
        currentScript: {
            src,
            getAttribute: (name: string) => (name === 'data-origin' ? dataOrigin : null),
        },
        querySelectorAll: (selector: string) => (selector === 'iframe' ? frames : []),
    };
    const context = vm.createContext({ window, document, URL });
    const run = () => {
        try {
            vm.runInContext(embedHostScript(), context);
        } catch {
            // A frame that throws when asked, as `frame({ throws: true })` does.
        }
    };

    for (let each = 0; each < runs; each += 1) {
        run();
    }

    return {
        run,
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

test('a frame never drops below the height its pasted code gives it', () => {
    const embed = frame(`${ORIGIN}/embed/Ab3dEf7h`, { height: '640' });
    const page = host([embed]);
    const resize = (height: number) => {
        page.send({
            origin: ORIGIN,
            source: embed.contentWindow,
            data: embedHeightMessage(height),
        });

        return embed.style.height;
    };

    assert.equal(resize(300), '640px');
    assert.equal(resize(900), '900px');
    assert.equal(resize(500), '640px');
});

test('a frame whose height is no number of pixels keeps the range as its floor', () => {
    const embed = frame(`${ORIGIN}/embed/Ab3dEf7h`, { height: '1000%' });
    const page = host([embed]);

    page.send({ origin: ORIGIN, source: embed.contentWindow, data: embedHeightMessage(90) });

    assert.equal(embed.style.height, `${clampEmbedHeight(90)}px`);
});

for (const content of [100, 800, 1590, 3000]) {
    test(`a frame resizes to the height its code was copied at, for content of ${content} px`, () => {
        // The live strip the embed draws on another page, which its posted height holds.
        const strip = 30;
        const embed = frame(`${ORIGIN}/embed/Ab3dEf7h`);
        const page = host([embed]);

        page.send({
            origin: ORIGIN,
            source: embed.contentWindow,
            data: embedHeightMessage(content + strip),
        });

        assert.equal(embed.style.height, `${embedCodeHeight({ content, strip })}px`);
    });
}

for (const [label, options, resizes] of [
    [
        'tag names the site in data-origin, from a rewritten address',
        { src: 'https://cdn.host.example/bundle.js', dataOrigin: ORIGIN },
        true,
    ],
    [
        'tag names an origin that is not http or https, from the site',
        { dataOrigin: 'javascript:alert(1)' },
        true,
    ],
    [
        'tag names an origin that is not http or https, from a rewritten address',
        { src: 'https://cdn.host.example/bundle.js', dataOrigin: 'ftp://developmentfinance.org' },
        false,
    ],
] as const) {
    test(`a script whose ${label} resizes the embed: ${resizes}`, () => {
        const embed = frame(`${ORIGIN}/embed/Ab3dEf7h`);
        const page = host([embed], options);

        page.send({ origin: ORIGIN, source: embed.contentWindow, data: embedHeightMessage(900) });

        assert.equal(embed.posted.length, resizes ? 1 : 0);
        assert.equal(embed.style.height, resizes ? `${clampEmbedHeight(900)}px` : '');
    });
}

test('a frame that throws when asked leaves the listener installed and the next frame asked', () => {
    const broken = frame(`${ORIGIN}/embed/Ab3dEf7h`, { throws: true });
    const embed = frame(`${ORIGIN}/embed/Zz9yXw8v`);
    const page = host([broken, embed], { runs: 1 });

    assert.equal(embed.posted.length, 1);
    page.send({ origin: ORIGIN, source: embed.contentWindow, data: embedHeightMessage(900) });

    assert.equal(page.listeners.length, 1);
    assert.equal(embed.style.height, `${clampEmbedHeight(900)}px`);
});

test('a script included twice installs one listener and watches each load once', () => {
    const embed = frame(`${ORIGIN}/embed/Ab3dEf7h`);
    const page = host([embed], { runs: 2 });

    assert.equal(page.listeners.length, 1);
    assert.equal(embed.loads.length, 1);
});

test('twenty tags run after twenty embeds ask each embed once, a later one once, and on load', () => {
    const embeds = Array.from({ length: 20 }, (_, index) => frame(`${ORIGIN}/embed/card${index}`));
    const page = host(embeds, { runs: 20 });
    const requests = () => embeds.reduce((sum, embed) => sum + embed.posted.length, 0);

    assert.equal(requests(), 20);

    const later = frame(`${ORIGIN}/embed/later`);

    embeds.push(later);
    page.run();
    page.run();
    assert.equal(later.posted.length, 1);
    assert.equal(requests(), 21);

    later.loads.forEach((listener) => listener({}));
    assert.equal(later.posted.length, 2);
    assert.equal(requests(), 22);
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
