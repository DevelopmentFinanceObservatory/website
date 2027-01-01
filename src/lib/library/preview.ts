import { wrappedLines } from '../studio/textFit.ts';

export const PREVIEW_TEXT_WIDTH = 560;

export const PREVIEW_TITLE_LINE = 1.1;
export const PREVIEW_SOURCES_LINE = 1.3;

// The 630 px card less the type label, the mark, the gaps and the margins.
const ROOM = 370;

const SOURCES_TYPE = 24;
const SOURCES_TYPE_SMALL = 20;

export type PreviewText = { titleSize: number; sources: string; sourcesSize: number };

/** The sources step down a size, then the title, and then the last names become "+N more". */
export const previewText = (title: string, names: readonly string[]): PreviewText => {
    const [large, small] = title.length > 48 ? [44, 36] : [56, 44];
    const fits = ({ titleSize, sources, sourcesSize }: PreviewText): boolean =>
        wrappedLines(title, PREVIEW_TEXT_WIDTH, 500, titleSize, 'anywhere') *
            titleSize *
            PREVIEW_TITLE_LINE +
            wrappedLines(sources, PREVIEW_TEXT_WIDTH, 400, sourcesSize, 'anywhere') *
                sourcesSize *
                PREVIEW_SOURCES_LINE <=
        ROOM;
    const listed = (count: number): string => {
        const shown = names.slice(0, count).join(' · ');

        return count < names.length ? `${shown} +${names.length - count}\u00a0more` : shown;
    };
    const whole = listed(names.length);
    const smallest = { titleSize: small, sourcesSize: SOURCES_TYPE_SMALL };
    const candidates: PreviewText[] = [
        { titleSize: large, sources: whole, sourcesSize: SOURCES_TYPE },
        { titleSize: large, sources: whole, sourcesSize: SOURCES_TYPE_SMALL },
        { ...smallest, sources: whole },
        ...names.slice(1).map((_, at) => ({
            ...smallest,
            sources: listed(names.length - 1 - at),
        })),
    ];

    return candidates.find(fits) ?? candidates.at(-1)!;
};
