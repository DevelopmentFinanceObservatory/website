import { readFileSync } from 'node:fs';

import { DOCUMENT_IDS, documentOf, documentsOf, readDocument } from './content.ts';
import { readSanity } from './copy.ts';
import { CMS_UNCONFIGURED, type CmsSetting } from './setting.ts';

// The build waits this long for Sanity before it fails.
const SNAPSHOT_TIMEOUT_MS = 30_000;

/**
 * The snapshot `pnpm build` writes (scripts/cms-snapshot.ts): the site's
 * documents from Sanity or from the copy file, one JSON document per line,
 * each as read, `_rev` included. It rejects when there is no setting, when
 * the read fails, and when a document is missing or refused, so a build
 * never holds a copy that fails its checks.
 */
export const snapshotOf = async (
    setting: CmsSetting,
    fetch: (url: string, init: RequestInit) => Promise<Response> = globalThis.fetch,
): Promise<string> => {
    if (!setting) {
        throw new Error(`no copy to snapshot: ${CMS_UNCONFIGURED}`);
    }

    const documents =
        'file' in setting
            ? documentsOf(readFileSync(setting.file, 'utf8'))
            : await readSanity(setting.sanity, fetch, SNAPSHOT_TIMEOUT_MS);

    const lines = DOCUMENT_IDS.map((id) => {
        const document = documentOf(documents, id);
        const read = readDocument(id, document);

        if (!read.ok) {
            throw new Error(`${id} is refused at ${read.refusal.field} (${read.refusal.reason})`);
        }

        return JSON.stringify(document);
    });

    return `${lines.join('\n')}\n`;
};
