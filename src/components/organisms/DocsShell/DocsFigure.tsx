import 'server-only';

import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';

import DocsFigureSteps from './DocsFigureSteps';

/**
 * A `figure` fence (remark.ts): two SVG drawings, inlined so their text takes
 * the page's fonts and their parts can be shown step by step, and drawn by
 * CSS alone: the wide one from 481 px, the narrow one below. remarkFigure
 * reads and sanitises both files from the corpus version as the page
 * compiles, so `wideSvg` and `narrowSvg` are markup this component inserts
 * as it is.
 *
 * A stepped figure takes its numbered list among `children`. The list items
 * become the steps, which DocsFigureSteps shows one at a time beside the
 * whole figure, and the plain list is what the page shows without
 * JavaScript. A `figcaption` among `children` closes the figure.
 */

type ListItem = ReactElement<{ children?: ReactNode; 'data-step-text'?: string }>;

/** The element of `type` among `children`, if there is one. */
const childOf = (children: ReactNode, type: string) =>
    Children.toArray(children).find(
        (child): child is ReactElement<{ children?: ReactNode }> =>
            isValidElement(child) && child.type === type,
    );

/** Each item of the list among `children`: its content, and its plain text
 *  (readSteps in remark.ts). */
const stepsOf = (children: ReactNode) =>
    Children.toArray(childOf(children, 'ol')?.props.children)
        .filter((item): item is ListItem => isValidElement(item))
        .map((item) => ({
            content: item.props.children,
            text: item.props['data-step-text'] ?? '',
        }));

const DocsFigure = ({
    wideSvg,
    narrowSvg,
    stepped,
    children,
}: {
    wideSvg: string;
    narrowSvg: string;
    stepped: boolean;
    children?: ReactNode;
}) => {
    const graphic = (
        <div className="docs-figure-graphic" data-graphic>
            {/* Sanitised by remarkFigure (svg.ts) as the page compiled. */}
            <div className="docs-figure-wide" dangerouslySetInnerHTML={{ __html: wideSvg }} />
            <div className="docs-figure-narrow" dangerouslySetInnerHTML={{ __html: narrowSvg }} />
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
                        <li key={index}>{step.content}</li>
                    ))}
                </ol>
            }
            caption={caption}
        />
    );
};

export default DocsFigure;
