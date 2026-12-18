import { readFileSync } from 'node:fs';

import {
    COLLECTION_MINIMUM,
    COLLECTION_TYPES,
    DOCUMENT_IDS,
    documentOf,
    documentsOf,
    itemsOf,
    readDocument,
    readItem,
    type Refusal,
} from './content.ts';
import { readSanity } from './copy.ts';
import { CMS_UNCONFIGURED, type CmsSetting } from './setting.ts';

// The build waits this long for Sanity before it fails.
const SNAPSHOT_TIMEOUT_MS = 30_000;

/**
 * The snapshot `pnpm build` writes (scripts/cms-snapshot.ts): the site's
 * documents from Sanity or from the copy file, one JSON document per line,
 * each as read, `_rev` included, and every item of each collection that
 * passes. It rejects when there is no setting, when the read fails, and when
 * one of the documents the site reads by id is missing or refused, so a build
 * never holds a copy that fails its checks. A refused item is left out and
 * logged, as the site leaves out one it has no passing version of, so it
 * holds back no deploy.
 */
export const snapshotOf = async (
    setting: CmsSetting,
    fetch: (url: string, init: RequestInit) => Promise<Response> = globalThis.fetch,
    warn: (line: string) => void = console.warn,
): Promise<string> => {
    if (!setting) {
        throw new Error(`no copy to snapshot: ${CMS_UNCONFIGURED}`);
    }

    const documents =
        'file' in setting
            ? documentsOf(readFileSync(setting.file, 'utf8'))
            : await readSanity(setting.sanity, fetch, SNAPSHOT_TIMEOUT_MS);

    const refusal = ({ refusal }: { refusal: Refusal }) => `${refusal.field} (${refusal.reason})`;
    const lines = [
        ...DOCUMENT_IDS.map((id) => {
            const document = documentOf(documents, id);
            const read = readDocument(id, document);

            if (!read.ok) {
                throw new Error(`${id} is refused at ${refusal(read)}`);
            }

            return JSON.stringify(document);
        }),
        ...COLLECTION_TYPES.flatMap((type) => {
            const passing = itemsOf(documents, type).flatMap((document) => {
                const read = readItem(type, document);

                if (!read.ok) {
                    warn(`cms: ${type} ${document._id} is refused at ${refusal(read)}, left out`);

                    return [];
                }

                return [JSON.stringify(document)];
            });

            if (passing.length < COLLECTION_MINIMUM[type]) {
                throw new Error(
                    `${type}: ${passing.length} pass, and a build needs ${COLLECTION_MINIMUM[type]}`,
                );
            }

            return passing;
        }),
    ];

    return `${lines.join('\n')}\n`;
};
