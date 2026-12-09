import 'server-only';

import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';

import DocsFigureSteps from './DocsFigureSteps';

import { streamFile } from '@/lib/docs/source/bucket';
import { docsFiles } from '@/lib/docs/source/source';
import { FIGURE_SVG_MAX_BYTES, prepareSvg, refuseUnsafeSvg } from '@/lib/docs/source/svg';

/**
 * A `figure` fence (remark.ts): two SVG files from the corpus, inlined so
 * their text takes the page's fonts and their parts can be shown step by
 * step, and drawn by CSS alone: the wide one from 481 px, the narrow one
 * below. The files are read where the page body renders, from the corpus
 * directory or the bucket, so the prerender before a version goes live reads
 * them too, and a missing or unsafe file refuses that version.
 *
 * A stepped figure takes its numbered list among `children`. The list items
 * become the steps, which DocsFigureSteps shows one at a time beside the
 * whole figure, and the plain list is what the page shows without
 * JavaScript. A `figcaption` among `children` closes the figure.
 */

const readBytes = async (name: string): Promise<Uint8Array | null> => {
    const source = await docsFiles();

    if (!('dir' in source)) {
        // Throws once the object runs past the cap, without buffering the rest.
        return source.bucket.read(`${source.prefix}${name}`, FIGURE_SVG_MAX_BYTES);
    }

    const file = await streamFile(source.dir, name);

    if (!file) {
        return null;
    }

    // A file on disk reports its size, so an oversized one is never read.
    if ((file.size ?? 0) > FIGURE_SVG_MAX_BYTES) {
        await file.body.cancel();

        throw new Error(`the figure file ${name} is larger than ${FIGURE_SVG_MAX_BYTES} bytes`);
    }

    return new Uint8Array(await new Response(file.body).arrayBuffer());
};

const readSvg = async (name: string): Promise<string> => {
    const bytes = await readBytes(name);

    if (!bytes) {
        throw new Error(`the figure file ${name} is not in the corpus`);
    }

    const svg = new TextDecoder().decode(bytes);

    refuseUnsafeSvg(name, svg);

    return svg;
};

type ListItem = ReactElement<{ children?: ReactNode }>;

/** The element of `type` among `children`, if there is one. */
const childOf = (children: ReactNode, type: string) =>
    Children.toArray(children).find(
        (child): child is ReactElement<{ children?: ReactNode }> =>
            isValidElement(child) && child.type === type,
    );

/** The content of each item of the list among `children`. */
const stepsOf = (children: ReactNode): ReactNode[] =>
    Children.toArray(childOf(children, 'ol')?.props.children)
        .filter((item): item is ListItem => isValidElement(item))
        .map((item) => item.props.children);

const DocsFigure = async ({
    wide,
    narrow,
    alt,
    stepped,
    children,
}: {
    wide: string;
    narrow: string;
    alt: string;
    stepped: boolean;
    children?: ReactNode;
}) => {
    const [wideSvg, narrowSvg] = await Promise.all([readSvg(wide), readSvg(narrow)]);
    const graphic = (
        <div className="docs-figure-graphic" data-graphic>
            <div
                className="docs-figure-wide"
                dangerouslySetInnerHTML={{
                    __html: prepareSvg(wide, wideSvg, 'docs-figure-svg', alt),
                }}
            />
            <div
                className="docs-figure-narrow"
                dangerouslySetInnerHTML={{
                    __html: prepareSvg(narrow, narrowSvg, 'docs-figure-svg', alt),
                }}
            />
        </div>
    );

    const caption = childOf(children, 'figcaption');

    if (!stepped) {
        return (
            <figure className="docs-figure">
                {graphic}
                {caption}
            </figure>
        );
    }

    const steps = stepsOf(children);

    return (
        <DocsFigureSteps
            graphic={graphic}
            steps={steps}
            fallback={
                <ol className="docs-figure-lines">
                    {steps.map((step, index) => (
                        <li key={index}>{step}</li>
                    ))}
                </ol>
            }
            caption={caption}
        />
    );
};

export default DocsFigure;
