/**
 * The Share dialog's Remove link control (`ShareModal`), pressed as its owner
 * would. The dialog is bundled with its children stubbed and called as a
 * function, its state kept here between draws, since the repository has no DOM
 * for tests.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import type { ReactElement, ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };

const COMPONENT_PATHS =
    /^(?:\.\/PublishPanel|@\/components\/(?:atoms\/(?:Button\/Button|Icon\/Icon)|molecules\/(?:Modal\/Modal|SegmentedTabs\/SegmentedTabs)))$/;
const HOOKS: Record<string, string> = {
    '../hooks/studioContext': 'export const useStudioVariant = () => null;',
    '../hooks/useCopied': 'export const useCopied = () => ({});',
    '../hooks/useLiveCards':
        'export const browserLiveDeps = { fetch: (...sent) => globalThis.fetch(...sent) };',
    '@/hooks/useEmbedFallback':
        'export const useEmbedFallback = () => ({ fallback: null, settled: true, forget() {} });',
    '@/lib/events/client': 'export const track = () => {};',
};

let slots: unknown[] = [];
let at = 0;
let effects: (() => void)[] = [];

const nodeRequire = createRequire(import.meta.url);
const react = {
    ...nodeRequire('react'),
    useState: (initial: unknown) => {
        const slot = at++;

        if (!(slot in slots)) slots[slot] = typeof initial === 'function' ? initial() : initial;

        return [
            slots[slot],
            (next: unknown) =>
                (slots[slot] = typeof next === 'function' ? next(slots[slot]) : next),
        ];
    },
    useRef: (initial: unknown) => {
        const slot = at++;

        return (slots[slot] ??= { current: initial });
    },
    useEffect: (effect: () => void) => effects.push(effect),
};

let ShareModal: (props: Props) => ReactElement;

test.before(async () => {
    const { outputFiles } = await build({
        entryPoints: [
            fileURLToPath(
                new URL(
                    '../../../components/organisms/Studio/modals/ShareModal.tsx',
                    import.meta.url,
                ),
            ),
        ],
        bundle: true,
        write: false,
        platform: 'node',
        format: 'cjs',
        external: ['react', 'react/jsx-runtime'],
        jsx: 'automatic',
        loader: { '.scss': 'empty' },
        plugins: [
            {
                name: 'stubs',
                setup(build) {
                    build.onResolve({ filter: /.*/ }, ({ path }) =>
                        COMPONENT_PATHS.test(path) || path in HOOKS
                            ? { path, namespace: 'stub' }
                            : undefined,
                    );
                    build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
                        contents:
                            HOOKS[path] ??
                            `export default ${JSON.stringify(path.split('/').at(-1))};`,
                    }));
                },
            },
        ],
    });
    const built = { exports: {} as { default: typeof ShareModal } };

    new Function('require', 'module', 'exports', outputFiles[0].text)(
        (id: string) => (id === 'react' ? react : nodeRequire(id)),
        built,
        built.exports,
    );
    ShareModal = built.exports.default;
});

/** Every element drawn under `node`. A component's own drawing is left out. */
const elementsOf = (node: ReactNode): ReactElement<Props>[] => {
    if (Array.isArray(node)) return node.flatMap(elementsOf);
    if (typeof node !== 'object' || node === null || !('props' in node)) return [];

    const element = node as ReactElement<Props>;

    return [element, ...elementsOf(element.props.children)];
};

const settled = () => new Promise((resolve) => setImmediate(resolve));

/** The dialog opened on a card by its owner, or by a guest, once its link is made. */
const opened = async (guest: boolean) => {
    slots = [];

    const draw = () => {
        at = 0;
        effects = [];

        return elementsOf(
            ShareModal({
                open: true,
                onOpenChange: () => {},
                scope: { kind: 'card', id: 'card', title: 'Aid' },
                title: 'Aid',
                data: [],
                offerLive: true,
                createShare: async () => ({ id: 'Live0006', cards: [] }),
                guest,
                snapshot: () => null,
            }),
        );
    };
    const button = (label: string) =>
        draw().find(({ type, props }) => type === 'Button' && props.children === label);

    draw();
    effects.forEach((effect) => effect());
    await settled();

    return {
        button,
        press: async (label: string) => {
            const found = button(label);

            assert.ok(found, label);
            (found.props.onClick as () => void)();
            await settled();
        },
        /** The words of each paragraph, and whether the link can be copied. */
        said: () => draw().flatMap(({ type, props }) => (type === 'p' ? [props.children] : [])),
        copyable: () => draw().some(({ props }) => 'onCopied' in props),
        alerts: () => draw().filter(({ props }) => props.role === 'alert').length,
    };
};

test('an owner removes a link after confirming, and again after a failure', async (t) => {
    const requests: string[] = [];
    let status = 502;

    t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
        requests.push(`${init.method} ${input}`);

        return new Response(null, { status });
    });

    const dialog = await opened(false);

    assert.ok(dialog.button('Make this link a snapshot'));
    await dialog.press('Remove link');
    assert.deepEqual(requests, []);
    assert.ok(
        dialog.said().some((text) => /embed.*downloads.*cannot be undone/.test(String(text))),
    );

    await dialog.press('Keep link');
    assert.ok(dialog.button('Make this link a snapshot'));

    await dialog.press('Remove link');
    await dialog.press('Remove link');
    assert.equal(dialog.alerts(), 1);
    assert.ok(dialog.copyable());

    status = 204;
    await dialog.press('Remove link');
    assert.deepEqual(requests, Array(2).fill('DELETE /api/share/Live0006'));
    assert.equal(dialog.copyable(), false);
    assert.equal(dialog.button('Remove link'), undefined);
    assert.equal(dialog.button('Make this link a snapshot'), undefined);
});

test('a guest is told to sign in and offered no removal', async () => {
    const dialog = await opened(true);

    assert.ok(dialog.copyable());
    assert.equal(dialog.button('Remove link'), undefined);
    assert.ok(dialog.said().some((text) => /Sign in to manage/.test(String(text))));
});
