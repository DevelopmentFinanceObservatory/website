'use client';

import { createShikiFactory, createShikiHighlighter } from 'fumadocs-core/highlight/shiki';
import type { OpenAPIRenderOptions, OperationObject, PathItemObject } from 'fumadocs-openapi';
import {
    createCodeUsageGeneratorRegistry,
    pathnameFromRequest,
    type CodeUsageGenerator,
    type InlineCodeUsageGenerator,
} from 'fumadocs-openapi/requests/generators';
import { curl } from 'fumadocs-openapi/requests/generators/curl';
import { javascript } from 'fumadocs-openapi/requests/generators/javascript';
import { python } from 'fumadocs-openapi/requests/generators/python';
import { createOpenAPIPageBase } from 'fumadocs-openapi/ui/base';
import { I18nProvider } from 'fumadocs-ui/contexts/i18n';
import { createHighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import type { ComponentProps } from 'react';

import DocsTryIt from './DocsTryIt';

import { dfoCodeTheme } from '@/lib/docs/design/codeTheme';
import {
    requestExample,
    requestTarget,
    type SchemaResolver,
} from '@/lib/docs/reference/requestSample';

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

const GENERATORS = {
    curl: withoutEmptyBearer(curl),
    js: withoutEmptyBearer(javascript),
    python: withoutEmptyBearer(python),
};

const codeUsages = createCodeUsageGeneratorRegistry();

for (const [id, generator] of Object.entries(GENERATORS)) {
    codeUsages.add(id, generator);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

// Fumadocs hands `generateCodeSamples` the operation from its magic proxy of
// the document (@scalar/json-magic), which reads a `$ref` node's target
// through `$ref-value`. Keys beside `$ref` win over the target's, as in
// Fumadocs' own `doc.resolve`, which DocsTryIt passes to requestExample.
const resolveRef: SchemaResolver = (node) => {
    if (!isRecord(node) || typeof node.$ref !== 'string') {
        return node;
    }

    const target = node['$ref-value'];
    const siblings = Object.entries(node).filter(([key]) => key !== '$ref' && key !== '$ref-value');

    return isRecord(target) ? { ...target, ...Object.fromEntries(siblings) } : target;
};

// The operation's first JSON media type and the body the Try-it box starts
// from for it (DocsTryIt picks the media type the same way). Fumadocs' own
// sample fills strings with "string" and leaves out the discriminator of a
// union, which the API refuses.
const tryItBody = (
    operation: OperationObject,
): { bodyMediaType: string; body: unknown } | undefined => {
    const requestBody = resolveRef(operation.requestBody);
    const content = isRecord(requestBody) ? resolveRef(requestBody.content) : undefined;

    if (!isRecord(content)) {
        return undefined;
    }

    const bodyMediaType = Object.keys(content).find((type) => /[/+]json$/.test(type));
    const media = bodyMediaType ? resolveRef(content[bodyMediaType]) : undefined;

    if (!bodyMediaType || !isRecord(media)) {
        return undefined;
    }

    return { bodyMediaType, body: requestExample(media, resolveRef) ?? {} };
};

const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

// Every operation replaces the registry's samples with ones that call the
// Try-it box's starting path and query and send its starting body. Fumadocs
// builds `data.url` by joining the server and its own pathname, which puts
// "string" where a required parameter has no example; the samples swap that
// pathname for the box's (requestTarget), placeholders included.
const generateCodeSamples = ({
    path,
    operation,
    pathItem,
}: {
    path: string;
    operation: OperationObject;
    pathItem: PathItemObject;
}): InlineCodeUsageGenerator[] => {
    const sample = tryItBody(operation);
    const target = requestTarget(
        path,
        [...asList(pathItem.parameters), ...asList(operation.parameters)],
        resolveRef,
    ).replace(/^\//, '');

    return Object.entries(GENERATORS).map(([id, generator]) => ({
        id,
        lang: generator.lang,
        label: generator.label,
        source: (data, context) => {
            const own = pathnameFromRequest(path, data).replace(/^\//, '');
            const url = data.url.endsWith(own)
                ? `${data.url.slice(0, data.url.length - own.length)}${target}`
                : data.url;

            return generator.generate({ ...data, ...sample, url }, context);
        },
    }));
};

type ExampleLayout = NonNullable<
    NonNullable<OpenAPIRenderOptions['content']>['renderAPIExampleLayout']
>;

// Fumadocs' sample column (the default layout of renderAPIExampleLayout) lets
// the request and response panels shrink together inside the sticky column,
// which leaves the request a few lines high. The request panel keeps its
// code's height up to 24rem and scrolls beyond; the response panel takes what
// is left.
const renderAPIExampleLayout: ExampleLayout = ({ selector, usageTabs, responseTabs }) => (
    <div className="prose-no-margin flex min-h-0 flex-col">
        {selector}
        <div className="flex max-h-[calc(24*var(--docs-rem))] shrink-0 flex-col">{usageTabs}</div>
        {responseTabs}
    </div>
);

// Fumadocs OpenAPI's section labels in sentence case. A key is the English
// label and, in brackets, the note its component passes to useTranslations.
const LABELS: Record<string, string> = {
    'Request Body(operation page)': 'Request body',
    'Response Body(operation page)': 'Response body',
    'Path Parameters(operation page)': 'Path parameters',
    'Query Parameters(operation page)': 'Query parameters',
    'Header Parameters(operation page)': 'Header parameters',
    'Cookie Parameters(operation page)': 'Cookie parameters',
    'Example Request(operation page)': 'Example request',
    'Example Requests(operation page)': 'Example requests',
    'Example Response(operation page)': 'Example response',
};

/**
 * One operation of the API reference: Fumadocs OpenAPI's page with its code
 * samples in curl, JavaScript and Python, highlighted in the docs code theme,
 * and the Try-it box (DocsTryIt) in place of Fumadocs' playground. The box
 * sends each call through the page's `proxyUrl` (src/app/api/docs/playground)
 * with the reader's cookies, so the call is counted against the reader's own
 * visitor allowance as a direct call from the site would be.
 */
const OpenApiPage = createOpenAPIPageBase({
    highlighter: createShikiHighlighter(() => shikiFactory.getOrInit(), {
        themes: { light: dfoCodeTheme },
        defaultColor: 'light',
    }),
    codeUsages,
    generateCodeSamples,
    content: { renderAPIExampleLayout },
    playground: { render: (props) => <DocsTryIt {...props} /> },
});

const DocsOpenApi = (props: ComponentProps<typeof OpenApiPage>) => (
    <I18nProvider translations={LABELS}>
        <OpenApiPage {...props} />
    </I18nProvider>
);

export default DocsOpenApi;
