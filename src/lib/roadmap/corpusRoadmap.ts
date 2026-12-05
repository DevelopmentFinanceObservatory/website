import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

/**
 * The roadmap in a docs corpus version (docs corpus contract, "Roadmap"):
 * `roadmap.json` names the tracks in tab order, and each track's categories
 * and entries sit in the document at the `file` its entry gives,
 * `roadmap/<track>.json`. The schemas follow dfo-docs'
 * `roadmap.schema.json` and `roadmap-track.schema.json` and read
 * `schema_version` 1 only, so a version written to another refuses its
 * corpus version and the site keeps the one before it.
 */

export const ROADMAP_INDEX_FILE = 'roadmap.json';

const id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

const indexSchema = z.object({
    schema_version: z.literal(1),
    tracks: z
        .array(
            z.object({
                id,
                label: z.string().min(1),
                description: z.string().optional(),
                file: z.string(),
            }),
        )
        .min(1),
});

const statusSchema = z.enum(['under-consideration', 'planned', 'in-development', 'released']);

const entrySchema = z.object({
    id,
    title: z.string().min(1),
    description: z.string(),
    categories: z.array(id).optional(),
    status: statusSchema,
    // "2026-Q3"
    expected: z
        .string()
        .regex(/^\d{4}-Q[1-4]$/)
        .optional(),
    released_on: z.iso.date().optional(),
    version: z.string().optional(),
    provenance: z.string().optional(),
    url: z.url({ protocol: /^https$/ }).optional(),
});

const trackSchema = z.object({
    schema_version: z.literal(1),
    track: id,
    categories: z.array(z.object({ id, label: z.string().min(1) })),
    entries: z.array(entrySchema),
});

export type RoadmapEntryStatus = z.infer<typeof statusSchema>;

export type RoadmapEntryData = z.infer<typeof entrySchema>;

export type RoadmapTrackData = {
    id: string;
    label: string;
    description?: string;
    categories: { id: string; label: string }[];
    entries: RoadmapEntryData[];
};

/** Every track, in tab order. */
export type RoadmapData = { tracks: RoadmapTrackData[] };

export class RoadmapRefusedError extends Error {
    override name = 'RoadmapRefusedError';
}

const readJson = (dir: string, file: string): unknown => {
    try {
        return JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
    } catch (error) {
        throw new RoadmapRefusedError(`${file} cannot be read as JSON`, { cause: error });
    }
};

const parse = <T>(schema: z.ZodType<T>, value: unknown, file: string): T => {
    const result = schema.safeParse(value);

    if (!result.success) {
        throw new RoadmapRefusedError(`${file}: ${z.prettifyError(result.error)}`);
    }

    return result.data;
};

/**
 * The roadmap of the corpus unpacked in `dir`, or null when the version has
 * no `roadmap.json`. Throws a RoadmapRefusedError when a file breaks its
 * schema, a track names a file outside `roadmap/<id>.json`, a track document
 * names another track, or an entry names a category its track does not
 * declare.
 */
export const readCorpusRoadmap = (dir: string): RoadmapData | null => {
    if (!existsSync(path.join(dir, ROADMAP_INDEX_FILE))) {
        return null;
    }

    const index = parse(indexSchema, readJson(dir, ROADMAP_INDEX_FILE), ROADMAP_INDEX_FILE);

    return {
        tracks: index.tracks.map((ref) => {
            // The contract fixes the file from the id, so a file elsewhere is
            // refused before it is read.
            if (ref.file !== `roadmap/${ref.id}.json`) {
                throw new RoadmapRefusedError(
                    `${ROADMAP_INDEX_FILE}: track ${ref.id} names the file ${ref.file}`,
                );
            }

            const track = parse(trackSchema, readJson(dir, ref.file), ref.file);

            if (track.track !== ref.id) {
                throw new RoadmapRefusedError(`${ref.file} holds track ${track.track}`);
            }

            const declared = new Set(track.categories.map((category) => category.id));
            const unknown = track.entries.flatMap((entry) =>
                (entry.categories ?? []).filter((category) => !declared.has(category)),
            );

            if (unknown.length > 0) {
                throw new RoadmapRefusedError(
                    `${ref.file}: entries name undeclared categories ${[...new Set(unknown)].join(', ')}`,
                );
            }

            return {
                id: ref.id,
                label: ref.label,
                ...(ref.description === undefined ? {} : { description: ref.description }),
                categories: track.categories,
                entries: track.entries,
            };
        }),
    };
};
