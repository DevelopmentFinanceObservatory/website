import assert from 'node:assert/strict';
import test from 'node:test';

import { mergeEdit } from '../client.ts';
import type { ArtifactText } from '../publish.ts';

const BASE: ArtifactText = {
    title: 'Aid, by year',
    description: 'Aid to health.',
    contentTitle: null,
    content: 'Aid rose.',
    topics: ['Debt', 'Health'],
};

const rows: {
    name: string;
    mine: Partial<ArtifactText>;
    theirs: Partial<ArtifactText>;
    text: Partial<ArtifactText>;
    conflicts: string[];
}[] = [
    {
        name: 'only mine changed',
        mine: { title: 'Aid' },
        theirs: {},
        text: { title: 'Aid' },
        conflicts: [],
    },
    {
        name: 'only theirs changed',
        mine: { title: 'Aid' },
        theirs: { description: 'Aid to health, corrected.', contentTitle: 'Notes' },
        text: { title: 'Aid', description: 'Aid to health, corrected.', contentTitle: 'Notes' },
        conflicts: [],
    },
    {
        name: 'both changed the same way',
        mine: { content: 'Aid fell.' },
        theirs: { content: 'Aid fell.' },
        text: { content: 'Aid fell.' },
        conflicts: [],
    },
    {
        name: 'both changed differently',
        mine: { title: 'Aid', content: 'Aid fell.' },
        theirs: { title: 'Health aid', description: 'Aid to health, corrected.' },
        text: { title: 'Aid', description: 'Aid to health, corrected.', content: 'Aid fell.' },
        conflicts: ['title'],
    },
    {
        name: 'topics merge one by one',
        mine: { topics: ['Health', 'Climate'] },
        theirs: { topics: ['Debt', 'Health', 'Trade'] },
        text: { topics: ['Health', 'Climate', 'Trade'] },
        conflicts: [],
    },
    {
        name: 'a topic both dropped stays dropped',
        mine: { topics: ['Health'] },
        theirs: { topics: ['Health', 'Trade'] },
        text: { topics: ['Health', 'Trade'] },
        conflicts: [],
    },
];

for (const row of rows) {
    test(`mergeEdit: ${row.name}`, () => {
        const merge = mergeEdit(BASE, { ...BASE, ...row.mine }, { ...BASE, ...row.theirs });

        assert.deepEqual(merge.text, { ...BASE, ...row.text });
        assert.deepEqual(merge.conflicts, row.conflicts);
    });
}
