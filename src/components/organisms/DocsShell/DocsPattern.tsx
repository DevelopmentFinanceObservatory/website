import { DocsDraftMark } from './DocsEssay';
import DocsLink from './DocsLink';

import type { Pattern, PatternBlock } from '@/lib/docs/source/patterns';

export const DocsPatternEyebrow = ({ pattern }: { pattern: Pattern }) => (
    <p className="docs-eyebrow">
        Pattern
        {pattern.draft && <DocsDraftMark />}
    </p>
);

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
