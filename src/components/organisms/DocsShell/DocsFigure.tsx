import 'server-only';

import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';

import DocsFigureSteps from './DocsFigureSteps';

/** A `figure` fence: two SVG drawings, inlined so that their text takes the page's fonts and their
 *  parts can be shown step by step. `remarkFigure` sanitises both as the page compiles, so this
 *  component inserts `wideSvg` and `narrowSvg` as they are. A stepped figure's numbered list among
 *  `children` is also what the page shows without JavaScript. */

type ListItem = ReactElement<{ children?: ReactNode; 'data-step-text'?: string }>;

const childOf = (children: ReactNode, type: string) =>
    Children.toArray(children).find(
        (child): child is ReactElement<{ children?: ReactNode }> =>
            isValidElement(child) && child.type === type,
    );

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
            {/* Sanitised by `remarkFigure` (`svg.ts`) as the page compiled. */}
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
