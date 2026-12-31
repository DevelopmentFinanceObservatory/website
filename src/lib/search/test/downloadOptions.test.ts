import assert from 'node:assert/strict';
import test from 'node:test';

import { downloadAriaLabel, downloadButtonLabel } from '../downloadOptions.ts';

const choices = { formatLabel: 'CSV', bundle: true };

test('downloadButtonLabel says the zip only while the bundle is on, and nothing of the file while it downloads', () => {
    const base = { ...choices, downloading: false };

    assert.equal(downloadButtonLabel(base), 'Download CSV (zip)');
    assert.equal(downloadButtonLabel({ ...base, bundle: false }), 'Download CSV');
    assert.equal(downloadButtonLabel({ ...base, downloading: true }), 'Preparing…');
});

test('downloadAriaLabel says the zip only while the bundle is on', () => {
    assert.equal(downloadAriaLabel({ ...choices, name: 'Aid' }), 'Download CSV of Aid as a zip');
    assert.equal(
        downloadAriaLabel({ ...choices, bundle: false, name: 'Aid' }),
        'Download CSV of Aid',
    );
});
