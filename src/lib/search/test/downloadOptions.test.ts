import assert from 'node:assert/strict';
import test from 'node:test';

import {
    downloadAriaLabel,
    downloadButtonLabel,
    type EnrichmentGroup,
    inFileNote,
} from '../downloadOptions.ts';
import { operationProgressText } from '../operationProgress.ts';

const PROVIDER_KINDS = 'official, private or a total';
const RECIPIENT_KINDS = 'a country or organisation, private or a total';

const group = (singular: string, named: boolean, kinds: string | null): EnrichmentGroup => ({
    column: singular,
    heading: singular,
    singular,
    named,
    kinds,
    entries: [],
});

test('inFileNote names the roles whose names and kinds the long layout writes', () => {
    const rows: [EnrichmentGroup[], string | null][] = [
        [
            [group('provider', true, PROVIDER_KINDS), group('recipient', true, RECIPIENT_KINDS)],
            'The file already names each provider and recipient, and says what kind each provider is, such as official, private or a total, and what kind each recipient is, such as a country or organisation, private or a total.',
        ],
        [
            [group('provider', true, PROVIDER_KINDS)],
            'The file already names each provider and says what kind each is, such as official, private or a total.',
        ],
        [
            [group('provider', true, null), group('recipient', true, RECIPIENT_KINDS)],
            'The file already names each provider and recipient, and says what kind each recipient is, such as a country or organisation, private or a total.',
        ],
        [
            [group('provider', false, PROVIDER_KINDS)],
            'The file already says what kind each provider is, such as official, private or a total.',
        ],
        [[group('recipient', true, null)], 'The file already names each recipient.'],
        [[group('provider', false, null)], null],
    ];

    for (const [groups, note] of rows) {
        assert.equal(inFileNote(groups), note);
    }
});

const choices = { formatLabel: 'CSV', bundleOffered: true, bundle: true };

test('downloadButtonLabel names the file that arrives', () => {
    const base = { ...choices, downloading: false, progress: null };
    const progress = { rows_written: 1234, estimate_rows: 2500000 };
    const rows: {
        name: string;
        args: Parameters<typeof downloadButtonLabel>[0];
        label: string;
    }[] = [
        { name: 'bundle on', args: base, label: 'Download CSV (zip)' },
        { name: 'bundle off', args: { ...base, bundle: false }, label: 'Download CSV' },
        {
            name: 'bundle not offered',
            args: { ...base, bundleOffered: false },
            label: 'Download CSV',
        },
        {
            name: 'downloading without progress',
            args: { ...base, downloading: true },
            label: 'Preparing…',
        },
        {
            name: 'downloading with progress',
            args: { ...base, downloading: true, progress },
            label: operationProgressText(progress),
        },
    ];

    for (const row of rows) {
        assert.equal(downloadButtonLabel(row.args), row.label, row.name);
    }
});

test('downloadAriaLabel says the zip only while the bundle is on', () => {
    const rows: { name: string; args: Parameters<typeof downloadAriaLabel>[0]; label: string }[] = [
        {
            name: 'bundle on',
            args: { ...choices, name: 'Aid' },
            label: 'Download CSV of Aid as a zip',
        },
        {
            name: 'bundle off',
            args: { ...choices, bundle: false, name: 'Aid' },
            label: 'Download CSV of Aid',
        },
        {
            name: 'bundle not offered',
            args: { ...choices, bundleOffered: false, name: 'Aid' },
            label: 'Download CSV of Aid',
        },
    ];

    for (const row of rows) {
        assert.equal(downloadAriaLabel(row.args), row.label, row.name);
    }
});
