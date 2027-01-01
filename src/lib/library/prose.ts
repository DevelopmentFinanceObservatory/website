/** Lines starting "- " or "• " are a list. Other single line breaks stay line breaks. */

export type ProseBlock = { type: 'paragraph'; lines: string[] } | { type: 'list'; items: string[] };

const BULLET = /^\s*[-•]\s+/;

export const parseProse = (text: string): ProseBlock[] => {
    const blocks: ProseBlock[] = [];

    for (const chunk of text.split(/\n\s*\n/)) {
        let current: ProseBlock | null = null;

        for (const line of chunk.split('\n').map((raw) => raw.trim())) {
            if (line === '') {
                continue;
            }

            if (BULLET.test(line)) {
                const item = line.replace(BULLET, '');

                if (current?.type === 'list') {
                    current.items.push(item);
                } else {
                    current = { type: 'list', items: [item] };
                    blocks.push(current);
                }
            } else if (current?.type === 'paragraph') {
                current.lines.push(line);
            } else {
                current = { type: 'paragraph', lines: [line] };
                blocks.push(current);
            }
        }
    }

    return blocks;
};
