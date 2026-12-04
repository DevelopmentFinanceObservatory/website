'use client';

import { createShikiFactory, createShikiHighlighter } from 'fumadocs-core/highlight/shiki';
import {
    createCodeUsageGeneratorRegistry,
    type CodeUsageGenerator,
} from 'fumadocs-openapi/requests/generators';
import { curl } from 'fumadocs-openapi/requests/generators/curl';
import { javascript } from 'fumadocs-openapi/requests/generators/javascript';
import { python } from 'fumadocs-openapi/requests/generators/python';
import { createOpenAPIPageBase } from 'fumadocs-openapi/ui/base';
import { createHighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';

import { dfoCodeTheme } from '@/lib/docs/design/codeTheme';

// The core highlighter with the four languages the samples and responses use,
// where `fumadocs-core/highlight/shiki/full` would ship every grammar.
const shikiFactory = createShikiFactory({
    init: () =>
        createHighlighterCore({
            langs: [
                import('shiki/langs/bash.mjs'),
                import('shiki/langs/javascript.mjs'),
                import('shiki/langs/python.mjs'),
                import('shiki/langs/json.mjs'),
            ],
            themes: [],
            engine: createJavaScriptRegexEngine(),
        }),
});

// A sample leaves out an Authorization header whose value is only the scheme:
// the key field is empty, and the API treats an empty bearer as no key.
const withoutEmptyBearer = (generator: CodeUsageGenerator): CodeUsageGenerator => ({
    ...generator,
    generate: (data, context) =>
        generator.generate(
            {
                ...data,
                header: Object.fromEntries(
                    Object.entries(data.header).filter(
                        ([name, input]) =>
                            name.toLowerCase() !== 'authorization' ||
                            String(input.value).trim().toLowerCase() !== 'bearer',
                    ),
                ),
            },
            context,
        ),
});

const codeUsages = createCodeUsageGeneratorRegistry();

codeUsages.add('curl', withoutEmptyBearer(curl));
codeUsages.add('js', withoutEmptyBearer(javascript));
codeUsages.add('python', withoutEmptyBearer(python));

/**
 * DocsOpenApi → one operation of the API reference: Fumadocs OpenAPI's page
 * with its code samples in curl, JavaScript and Python, highlighted in the
 * docs code theme, and its playground. The playground sends each call
 * through the page's `proxyUrl` (src/app/api/docs/playground) with the
 * reader's cookies, so the call is counted against the reader's own visitor
 * allowance as a direct call from the site would be.
 */
const DocsOpenApi = createOpenAPIPageBase({
    highlighter: createShikiHighlighter(() => shikiFactory.getOrInit(), {
        themes: { light: dfoCodeTheme },
        defaultColor: 'light',
    }),
    codeUsages,
    playground: { fetchOptions: { proxyForwardCookie: false, requestTimeout: 60 } },
});

export default DocsOpenApi;
