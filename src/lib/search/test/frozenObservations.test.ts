import assert from 'node:assert/strict';
import test from 'node:test';

import { bindSnapshotParts, frozenRefSpecId, unreadableSpecIds } from '../frozenObservations.ts';

const part = (specId: string, status = 'definite') => ({
    status,
    ...(status === 'definite' && { spec: { spec_id: specId } }),
});

test('a replay that returns another spec_id still binds the ref it answers', () => {
    const bindings = bindSnapshotParts(
        [{ specId: 'spec_stored_a' }, { specId: 'spec_stored_b' }, { specId: 'spec_stored_c' }],
        { parts: [part('spec_replayed_a'), part('spec_x', 'no_data'), part('spec_stored_c')] },
    );

    assert.equal(frozenRefSpecId(bindings, 0, 'spec_replayed_a'), 'spec_stored_a');
    assert.equal(frozenRefSpecId(bindings, 1, 'spec_x'), null);
    assert.equal(frozenRefSpecId(bindings, 2, 'spec_stored_c'), 'spec_stored_c');
    // An edit that moves the part to another spec_id drops the frozen rows.
    assert.equal(frozenRefSpecId(bindings, 0, 'spec_edited'), null);
    // The stored id alone does not reach the rows when the replay changed it.
    assert.equal(frozenRefSpecId(bindings, 0, 'spec_stored_a'), null);
});

test('a replay with a different part count leaves every part unreadable', () => {
    const bindings = bindSnapshotParts([{ specId: 'spec_a' }, { specId: 'spec_b' }], {
        parts: [part('spec_a'), part('spec_x', 'no_data'), part('spec_c')],
    });

    assert.equal(frozenRefSpecId(bindings, 0, 'spec_a'), null);
    assert.equal(frozenRefSpecId(bindings, 2, 'spec_c'), null);
    assert.deepEqual(
        [...unreadableSpecIds(bindings, new Map())],
        [
            ['spec_a', 'failed'],
            ['spec_c', 'failed'],
        ],
    );
});

test('an unreadable ref names the spec_id its part shows', () => {
    const bindings = bindSnapshotParts([{ specId: 'spec_a' }, { specId: 'spec_b' }], {
        parts: [part('spec_a2'), part('spec_b2')],
    });

    assert.deepEqual(
        [...unreadableSpecIds(bindings, new Map([['spec_b', 'withdrawn']]))],
        [['spec_b2', 'withdrawn']],
    );
    assert.deepEqual(
        [...unreadableSpecIds([], new Map([['spec_b', 'failed']]))],
        [['spec_b', 'failed']],
    );
});
