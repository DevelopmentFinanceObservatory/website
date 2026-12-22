import { DocsDraftMark } from './DocsEssay';
import DocsLink from './DocsLink';

import type { Pattern, PatternBlock } from '@/lib/docs/source/patterns';

/** The eyebrow over a pattern's title: "Pattern", with the draft mark. */
export const DocsPatternEyebrow = ({ pattern }: { pattern: Pattern }) => (
    <p className="docs-eyebrow">
        Pattern
        {pattern.draft && <DocsDraftMark />}
    </p>
);

/** The pages a pattern combines, each a link in a hairline box under the
 *  label "Building blocks". Nothing when it names none. */
export const DocsPatternBlocks = ({ blocks }: { blocks: PatternBlock[] }) =>
    blocks.length > 0 && (
        <div className="docs-pattern-blocks not-prose">
            <span className="docs-pattern-blocks-label">Building blocks</span>
            <ul>
                {blocks.map((block) => (
                    <li key={block.url}>
                        <DocsLink href={block.url}>{block.title}</DocsLink>
                    </li>
                ))}
            </ul>
        </div>
    );

/**
 * The list under the patterns index (`template: pattern-index`): one row per
 * pattern, by title, with its draft mark, description and building blocks.
 */
export const DocsPatternList = ({ patterns }: { patterns: Pattern[] }) =>
    patterns.length > 0 && (
        <ol className="docs-pattern-list not-prose">
            {patterns.map((pattern) => (
                <li key={pattern.url}>
                    <h2 className="docs-pattern-list-title">
                        <DocsLink href={pattern.url}>{pattern.title}</DocsLink>
                        {pattern.draft && <DocsDraftMark />}
                    </h2>
                    {pattern.description && (
                        <p className="docs-pattern-list-description">{pattern.description}</p>
                    )}
                    <DocsPatternBlocks blocks={pattern.blocks} />
                </li>
            ))}
        </ol>
    );
