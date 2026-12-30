/**
 * A refusal for withdrawn data, at each place that reads one: it carries one
 * code and one sentence and offers no retry, whichever form the API sent.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createWaitGate, serveLatestVersionDownload } from '../shareDownload.ts';
import { shareFailure, shareRefused } from '../shareMessage.ts';
import { DatasetsRequestError, readPreviewJob, requestPreviewVersion } from '../v2/datasets.ts';
import { canRetryPreview } from '../v2/run.ts';
import { requestVersionFacts } from '../versionRequest.ts';
import {
    isWithdrawnRefusal,
    THIS_VERSION_WITHDRAWN,
    VERSION_WITHDRAWN,
    withdrawnLinkText,
    WITHDRAWN_TEXT,
} from '../withdrawn.ts';
import { apisReplies, jobBody, problemBody, problemReply } from '../../test/contractBodies.ts';

const SPEC = 'spec_0123456789abcdef0123456789abcdef';
const BASE = 'https://api';

const withdrawnV2 = apisReplies((async () =>
    problemReply(410, 'version_withdrawn', {
        detail: `Version of ${SPEC} was withdrawn.`,
    })) as unknown as typeof fetch);

const REFUSED = { code: VERSION_WITHDRAWN, message: WITHDRAWN_TEXT, retryable: false };

test('a refusal is for withdrawn data by its code or its cause, and by nothing else', () => {
    for (const body of [
        { code: 'snapshot_revoked' },
        { code: 'operation_failed', cause: { code: 'snapshot_revoked' } },
        { code: 'version_withdrawn' },
        { code: 'operation_failed', cause: 'version_withdrawn' },
        { code: 'frame_unavailable', cause: { code: 'revoked' } },
        { code: 'frame_unavailable', cause: 'revoked' },
    ]) {
        assert.equal(isWithdrawnRefusal(body), true, JSON.stringify(body));
    }

    for (const body of [
        null,
        'version_withdrawn',
        {},
        { code: 'version_replaced' },
        { code: 'operation_failed', cause: { code: 'excel_limit' } },
        { code: 'operation_failed', cause: null },
        { code: 'frame_unavailable' },
        { code: 'frame_unavailable', cause: { code: 'expired' } },
    ]) {
        assert.equal(isWithdrawnRefusal(body), false, JSON.stringify(body));
    }
});

test('a link to one version never says its data will show again, and a link to the latest does', () => {
    assert.equal(withdrawnLinkText('cv_a'), THIS_VERSION_WITHDRAWN);

    for (const none of [null, undefined]) {
        assert.equal(withdrawnLinkText(none), WITHDRAWN_TEXT);
    }
});

test('a version request for withdrawn data reads as a withdrawal', async () => {
    await assert.rejects(requestVersionFacts(SPEC, { fetchImpl: withdrawnV2 }), REFUSED);
});

test('a preview of withdrawn data offers no other try, refused at once or by its job', async () => {
    const job = apisReplies((async () =>
        Response.json(
            jobBody({
                id: 'job_01J0000000000000000000000A',
                dataset: SPEC,
                status: 'failed',
                problem: problemBody(410, 'version_withdrawn', { detail: 'Version x.' }),
            }),
            { headers: { 'cache-control': 'no-store' } },
        )) as unknown as typeof fetch);

    for (const refused of [
        requestPreviewVersion(SPEC, { fetchImpl: withdrawnV2 }),
        readPreviewJob('/v2/jobs/job_01J0000000000000000000000A', { fetchImpl: job }),
    ]) {
        await assert.rejects(refused, (error: unknown) => {
            assert.ok(error instanceof DatasetsRequestError && error.problem);
            assert.equal(error.problem.detail, WITHDRAWN_TEXT);
            assert.equal(
                canRetryPreview({ kind: 'problem', problem: error.problem, status: error.status }),
                false,
            );

            return true;
        });
    }
});

test('a share of withdrawn data says so, and offers neither a retry nor live data', () => {
    for (const mode of ['live', 'snapshot'] as const) {
        assert.deepEqual(
            shareFailure(mode, shareRefused({ retryable: REFUSED.retryable }, REFUSED.code)),
            { text: WITHDRAWN_TEXT, asksRetry: false, offersLive: false },
        );
    }

    // The share names a stored version that was withdrawn.
    assert.deepEqual(
        shareFailure('snapshot', shareRefused({ retryable: false }, 'version_withdrawn:revoked')),
        { text: THIS_VERSION_WITHDRAWN, asksRetry: false, offersLive: false },
    );
    assert.equal(
        shareFailure('snapshot', shareRefused(null, 'member_not_resolvable')).offersLive,
        true,
    );
});

test("a live share's download link answers 410 with the sentence", async () => {
    assert.deepEqual(
        await serveLatestVersionDownload({
            base: BASE,
            specId: SPEC,
            rendering: { format: 'csv', bundle: true },
            gate: createWaitGate(1),
            fetchImpl: withdrawnV2,
        }),
        { kind: 'reply', status: 410, text: WITHDRAWN_TEXT },
    );
});
