/**
 * What the v1 search page writes and reads with every v2 switch off: the
 * Studio seed of a definite part (handoffSeeds), a share's stored payload
 * and its read-back (searchSharePayload, searchShareOf), an edited search's
 * permalink (encodePermalinkState) and the reader a share download takes
 * (selectShareDownload, then the download route's dispatch).
 *
 * `produce` runs each writer and reader on the search fixtures and returns
 * the results. Run as a script, it writes them to the file its first
 * argument names:
 *
 *     node src/lib/search/test/switchOffGoldens.ts <out.json> [<fixtures index>]
 *
 * fixtures/switch-off-goldens.json is that file, written by this script in
 * a copy of the base commit (the step 4 website, before v2 search) over this
 * tree's fixtures, so switchOffGoldens.test.ts holds the current tree to the
 * base's bytes. The download reader is passed in, since the base dispatches
 * in the route itself.
 *
 * No database or path-alias dependency, so `node --test` imports it.
 */

import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { encodePermalinkState } from '../permalink.ts';
import { searchShareOf, searchSharePayload } from '../searchSharePayload.ts';
import { readSearchShareRequest, searchSharePart } from '../searchShareRequest.ts';
import { selectShareDownload, type ShareDownload } from '../shareDownload.ts';
import { handoffSeeds } from '../studioHandoff.ts';
import { type HydratedPart, knownPart, type Part } from '../types.ts';
import { resolution } from './fixtures/resolution.ts';

/** The fixtures every writer runs on. */
export const GOLDEN_FIXTURES = [
    'definite-single',
    'definite-rank-operation',
    'definite-explain-operation',
    'definite-explain-edited',
    'region-group',
    'two-part-ambiguous',
] as const;

/** The reader a share download takes, as the route dispatches it. */
export type DownloadDecision =
    | { reader: 'refused'; status: number }
    | { reader: 'live'; path: string }
    | { reader: 'snapshot'; path: string; artifactDigest: string | null }
    | { reader: 'version'; specId: string; version: string; artifactDigest: string };

export type Decide = (
    share: { refs: { version?: string }[]; identityVersion?: number },
    target: Exclude<ShareDownload, { kind: 'refused' }>,
    versions: boolean,
) => DownloadDecision;

const hydratedParts = (body: unknown): HydratedPart[] =>
    (resolution(body).parts as Part[]).map((part, index) => {
        const known = knownPart(part);

        return {
            index,
            variableText: part.variable_text ?? null,
            part,
            hydratedSpec: known?.status === 'definite' ? known.spec : null,
            observationsPending: false,
            phase: 'done',
            editError: null,
        };
    });

const DIGEST = `sha256:${'d'.repeat(64)}`;

/** Each writer's and reader's output on `fixtures`, the fixture registry. */
export const produce = async (
    fixtures: Record<string, unknown>,
    decide: Decide,
): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};

    for (const name of GOLDEN_FIXTURES) {
        const parts = hydratedParts(fixtures[name]);
        const definite = parts.filter((part) => part.hydratedSpec !== null);
        const shared = definite.map((part) => searchSharePart(part as never));
        const shares: Record<string, unknown> = {};

        for (const mode of ['live', 'snapshot'] as const) {
            for (const onVersionPath of [false, true]) {
                if (mode === 'live' && onVersionPath) continue;

                const body = JSON.parse(
                    JSON.stringify({ kind: 'search', mode, query: `Q ${name}`, parts: shared }),
                );
                const request = readSearchShareRequest(body);

                if (!request) {
                    shares[`${mode}:${onVersionPath}`] = null;
                    continue;
                }

                const payload = searchSharePayload(
                    request.query,
                    request.parts.map((part, index) => ({
                        part,
                        captured:
                            mode === 'snapshot'
                                ? {
                                      specId: part.specId,
                                      contentVersion: `cv_${String(index).repeat(32)}`,
                                      artifactDigest: DIGEST,
                                      ...(onVersionPath
                                          ? { version: `cv_${String(index).repeat(32)}` }
                                          : {}),
                                  }
                                : null,
                    })),
                );
                const stored = JSON.parse(JSON.stringify(payload));
                const read = searchShareOf({
                    id: 'shr_golden',
                    kind: 'search',
                    mode,
                    title: request.query,
                    createdAt: '2026-12-16T00:00:00Z',
                    payload: stored,
                } as never);
                const downloads: Record<string, DownloadDecision> = {};

                for (const versions of [false, true]) {
                    for (const part of [null, '0', '1']) {
                        const query = new URLSearchParams(part === null ? {} : { part });
                        const target = read ? selectShareDownload({ share: read, query }) : null;

                        if (!target || !read) continue;

                        downloads[`versions=${versions} part=${part}`] =
                            target.kind === 'refused'
                                ? { reader: 'refused', status: target.status }
                                : decide(read, target, versions);
                    }
                }

                shares[`${mode}:${onVersionPath}`] = {
                    payload: JSON.stringify(payload),
                    read: JSON.stringify(read),
                    downloads,
                };
            }
        }

        out[name] = {
            seeds: JSON.stringify(handoffSeeds(parts)),
            permalink: await encodePermalinkState({
                query: `Q ${name}`,
                edits: definite.flatMap((part) =>
                    part.part?.entry?.entry_kind === 'identity'
                        ? [
                              {
                                  part: part.index,
                                  variableText: part.variableText,
                                  entry: part.part.entry,
                              },
                          ]
                        : [],
                ),
            }),
            shares,
        };
    }

    return out;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [, , outPath, fixturesPath] = process.argv;
    const { fixtures } = await import(
        fixturesPath ? pathToFileURL(fixturesPath).href : './fixtures/index.ts'
    );
    const { versionSnapshot } = await import('../shareDownload.ts');

    // The base route's dispatch (src/app/s/[id]/download/route.ts).
    const decide: Decide = (_share, target, versions) => {
        const onVersion = versionSnapshot(target, versions);

        if (onVersion) return { reader: 'version', ...onVersion };

        return target.kind === 'snapshot'
            ? { reader: 'snapshot', path: target.path, artifactDigest: target.artifactDigest }
            : { reader: 'live', path: target.path };
    };

    writeFileSync(outPath!, `${JSON.stringify(await produce(fixtures, decide), null, 2)}\n`);
}
