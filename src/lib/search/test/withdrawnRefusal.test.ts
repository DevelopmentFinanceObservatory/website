/**
 * A refusal for withdrawn data, at each place that reads one: it carries one
 * code and one sentence and offers no retry, whichever form the API sent.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { pollOperation } from '../operationPoll.ts';
import { mintDataset } from '../searchClient.ts';
import { createWaitGate, serveLatestVersionDownload, serveLiveDownload } from '../shareDownload.ts';
import { shareFailure, shareRefused } from '../shareMessage.ts';
import { captureSnapshot, pinArtifact, pinVersionFrame } from '../snapshot.ts';
import { DatasetsRequestError, readPreviewJob, requestPreviewVersion } from '../v2/datasets.ts';
import { canRetryPreview } from '../v2/run.ts';
import { requestVersionFacts } from '../versionRequest.ts';
import {
    isWithdrawnRefusal,
    THIS_VERSION_WITHDRAWN,
    VERSION_WITHDRAWN,
    withdrawal,
    withdrawnLinkText,
    WITHDRAWN_TEXT,
} from '../withdrawn.ts';
import { apisReplies, jobBody, problemBody, problemReply } from '../../test/contractBodies.ts';

const SPEC = 'spec_0123456789abcdef0123456789abcdef';
const BASE = 'https://api';

/** The two forms `/api` refuses withdrawn data in: the request's own, and a
 *  failed job's, whose status and `retryable` say it may be asked again. */
const REVOKED = { code: 'snapshot_revoked', detail: `'${SPEC}' was taken down` };
const FAILED_JOB = {
    code: 'operation_failed',
    detail: 'operation did not complete',
    retryable: true,
    cause: { code: 'snapshot_revoked' },
};

const answering = (status: number, body: unknown) =>
    (async () => Response.json(body, { status })) as unknown as typeof fetch;

/** `/api`'s mint: 202 with a job, whose poll answers `job`. */
const failingJob = (status: number, job: unknown) =>
    (async (url: string) =>
        String(url).includes('/operations/')
            ? Response.json(job, { status })
            : Response.json(
                  { operation: { operation_id: 'op_1f', status: 'pending', poll: '/p' } },
                  { status: 202 },
              )) as unknown as typeof fetch;

const withdrawnV2 = apisReplies((async () =>
    problemReply(410, 'version_withdrawn', {
        detail: `Version of ${SPEC} was withdrawn.`,
    })) as unknown as typeof fetch);

const REFUSED = { code: VERSION_WITHDRAWN, message: WITHDRAWN_TEXT, retryable: false };

test('a refusal is for withdrawn data by its code or its cause, and by nothing else', () => {
    for (const body of [
        REVOKED,
        FAILED_JOB,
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

test('every download request reads a withdrawal alike', async (t) => {
    await assert.rejects(requestVersionFacts(SPEC, { fetchImpl: withdrawnV2 }), REFUSED);

    const poll = (body: unknown) =>
        pollOperation(
            { operation_id: 'op_1f', status: 'pending', poll: '/p' },
            { fetchImpl: () => answering(500, body)(''), sleep: async () => {} },
        );

    await assert.rejects(poll(FAILED_JOB), REFUSED);
    await assert.rejects(poll({ ...FAILED_JOB, cause: { code: 'excel_limit' } }), {
        code: 'operation_failed',
        retryable: true,
    });

    t.mock.method(globalThis, 'fetch', answering(410, REVOKED));
    await assert.rejects(mintDataset({ spec_id: SPEC, format: 'csv' }), {
        code: VERSION_WITHDRAWN,
        message: WITHDRAWN_TEXT,
    });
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

test('a share of withdrawn data says so, and offers neither a retry nor live data', async () => {
    const refused = await captureSnapshot({
        base: BASE,
        specId: SPEC,
        definition: null,
        principal: 'site',
        pollDeadlineMs: 1_000,
        fetchImpl: answering(410, REVOKED),
    }).catch((error: unknown) => error as Error & { code: string; retryable: boolean });

    assert.ok(refused instanceof Error);

    for (const mode of ['live', 'snapshot'] as const) {
        assert.deepEqual(
            shareFailure(mode, shareRefused({ retryable: refused.retryable }, refused.code)),
            { text: WITHDRAWN_TEXT, asksRetry: false, offersLive: false },
        );
    }

    // The share names a stored version that was withdrawn.
    assert.deepEqual(
        shareFailure('snapshot', shareRefused({ retryable: false }, 'version_withdrawn:revoked')),
        { text: THIS_VERSION_WITHDRAWN, asksRetry: false, offersLive: false },
    );
    assert.equal(shareFailure('snapshot', shareRefused(null, 'over_ceiling')).offersLive, true);
});

test('a pin keeps the code of a withdrawal, from the version read and from the door', async () => {
    const version = { base: BASE, specId: SPEC, contentVersion: 'cv_a', principal: 'site' };
    const fetchImpl = answering(410, REVOKED);

    await assert.rejects(
        pinVersionFrame({ ...version, definition: null, pollDeadlineMs: 1_000, fetchImpl }),
        REFUSED,
    );
    await assert.rejects(
        pinArtifact({ ...version, artifactDigest: 'sha256:a', fetchImpl }),
        REFUSED,
    );
});

test("a share's download link answers 410 with the sentence, by every way to the file", async () => {
    const rendering = { format: 'csv', bundle: true };
    const live = (fetchImpl: typeof fetch, pin = async () => {}) =>
        serveLiveDownload({
            shareId: 'abc',
            target: { kind: 'live', specId: SPEC, rendering, path: `/api/datasets/${SPEC}` },
            html: false,
            base: BASE,
            gate: createWaitGate(1),
            pin,
            fetchImpl,
            sleep: async () => {},
        });

    for (const answer of [
        serveLatestVersionDownload({
            base: BASE,
            specId: SPEC,
            rendering,
            gate: createWaitGate(1),
            fetchImpl: withdrawnV2,
        }),
        live(answering(410, REVOKED)),
        live(failingJob(500, FAILED_JOB)),
        // Withdrawn between the build and the pin of its file.
        live(
            answering(200, {
                artifacts: [
                    {
                        artifact_digest: 'sha256:a',
                        url: '/api/datasets/files/a',
                        rendering: { format: 'csv', bundle: true },
                    },
                ],
            }),
            async () => {
                throw withdrawal();
            },
        ),
    ]) {
        assert.deepEqual(await answer, { kind: 'reply', status: 410, text: WITHDRAWN_TEXT });
    }
});
