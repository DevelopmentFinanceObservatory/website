import assert from 'node:assert/strict';
import test from 'node:test';

import { sharedRefEntry } from '../datasetEntries.ts';
import { fetchSearchShare } from '../searchClient.ts';
import { searchShareOf } from '../searchSharePayload.ts';
import { record, SHARE_ID } from './fixtures/storedShare.ts';

test('the v1 page replays only the compatible parts of a mixed snapshot', async (t) => {
    const share = searchShareOf(record('snapshot'))!;
    const base = { ...share.v1Refs![0]!, partIndex: 7, variableText: null };
    const derived = { ...base, partIndex: 2, identity: { inputs: {}, steps: [] } };
    const versioned = { ...base, partIndex: 5, identity: { identity_version: 2, shape: {} } };
    const storedEntry = {
        ...base,
        partIndex: 6,
        entry: { ...sharedRefEntry(base), variable_text: 'aid', identity: derived.identity },
    };
    const incompatible = [derived, versioned, storedEntry];
    const replies = [
        { ...share, v1Refs: [...incompatible, base] },
        { ...share, v1Refs: incompatible },
    ];
    t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()));

    const opened = await fetchSearchShare(SHARE_ID);

    assert.deepEqual(
        opened?.refs.map((ref) => ref.partIndex),
        [7],
    );
    assert.deepEqual(opened?.refs.map(sharedRefEntry), [
        { entry_kind: 'identity', identity: base.identity, variable_text: share.query },
    ]);
    assert.equal(await fetchSearchShare(SHARE_ID), null);
});
