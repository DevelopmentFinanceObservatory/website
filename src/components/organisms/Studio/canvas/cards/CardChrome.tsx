'use client';

import { useEffect, useState } from 'react';

import BuiltWithMark from './BuiltWithMark';
import styles from './CardChrome.module.scss';
import { LiveDot } from '../LiveNote';

import Icon from '@/components/atoms/Icon/Icon';
import HoverPopup from '@/components/molecules/HoverPopup/HoverPopup';
import { type CardInfo, creditedNames, sourceLine } from '@/lib/chat/widgets';
import { faceCaveatsOf } from '@/lib/studio/liveCards';
import { noteParts } from '@/lib/studio/noteLinks';

// A chrome-bar tag ("Source Name") with its content in the house popup.
// Without content it's a plain label.
const InfoTag = ({ label, content }: { label: string; content?: string }) =>
    content ? (
        <HoverPopup
            label={label}
            triggerClassName={styles.source}
            contentClassName={styles.sourceMenu}
            trigger={
                <>
                    <Icon name="info" className={styles.sourceIcon} />
                    {label}
                </>
            }
        >
            {content}
        </HoverPopup>
    ) : (
        <span className={styles.source}>{label}</span>
    );

// The attribution line: the info mark, the first source's full name dotted
// underlined as a link, over as many lines as it takes, and how many more the
// card cites. "Source:" is read out and not shown. A card DFO computed from
// sources it credits none of reads "Source: DFO calculation". A click anywhere
// on it opens the More Info panel, which lists every source in full. A card
// that names no source shows the mark alone. Without the frame's info (a text
// card, an older save) the bar keeps the plain tag.
const SourceLine = ({ info, onInfo }: { info: CardInfo; onInfo: () => void }) => {
    const credit = sourceLine(info);

    return (
        <button
            type="button"
            className={styles.sourceLine}
            aria-label={credit ? undefined : 'More Info about this card'}
            title="More Info"
            onClick={onInfo}
        >
            <Icon name="info" className={styles.sourceIcon} />
            {credit && (
                <span className={styles.creditText}>
                    <span className={credit.first ? styles.srOnly : undefined}>{credit.lead}</span>{' '}
                    {credit.first && <span className={styles.creditName}>{credit.first}</span>}
                    {credit.more > 0 && ` +${credit.more} more`}
                </span>
            )}
        </button>
    );
};

// The credit of a card with no More Info to open: every source by name, led by
// the word `SourceLine` reads out.
const PlainSource = ({ source, info }: { source?: string; info?: CardInfo }) => {
    const names = creditedNames({ source, info });

    if (names.length === 0) {
        const credit = info && sourceLine(info);

        return credit && <span className={styles.sourceText}>{credit.lead}</span>;
    }

    return (
        <span className={styles.sourceText}>
            <span className={styles.srOnly}>{names.length > 1 ? 'Sources:' : 'Source:'}</span>{' '}
            {names.join(', ')}
        </span>
    );
};

// Whether a note runs past its capped height. The observer reports on
// observe() and whenever the note's box changes size. A new note
// re-observes, since a note that stays at the cap keeps the same box.
const useNoteScrolls = (note: string) => {
    const [node, setNode] = useState<HTMLElement | null>(null);
    const [scrolls, setScrolls] = useState(false);

    useEffect(() => {
        if (!node) {
            return;
        }

        const observer = new ResizeObserver(() =>
            setScrolls(node.scrollHeight > node.clientHeight),
        );

        observer.observe(node);

        return () => observer.disconnect();
    }, [node, note]);

    return [setNode, scrolls] as const;
};

// The user's note under the source, in the same indented form, with the
// links written into it (lib/studio/noteLinks). A long note stops at a fixed
// height, the same on every card, and scrolls inside the foot. The scroller
// takes focus for the arrow keys, and `data-no-drag` keeps a press on it from
// panning the board (cardPress.ts), so a finger scrolls the note.
const NoteLine = ({ note }: { note: string }) => {
    const [noteRef, scrolls] = useNoteScrolls(note);

    return (
        <p className={styles.note}>
            <Icon name="note" className={styles.noteIcon} />
            {/* Read out, so a listener hears where the source ends and the
                note begins. */}
            <span className={styles.srOnly}>Note: </span>
            <span
                ref={noteRef}
                className={styles.noteText}
                // Download Image measures the note by it (lib/studio/cardImage).
                data-note=""
                {...(scrolls && { tabIndex: 0, 'data-no-drag': '' })}
            >
                {noteParts(note).map((part, index) =>
                    part.href ? (
                        <a
                            key={index}
                            href={part.href}
                            className={styles.noteLink}
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            {part.text}
                        </a>
                    ) : (
                        part.text
                    ),
                )}
            </span>
        </p>
    );
};

// What the card's data leaves out, on one line above the source, or wrapped on
// a narrow stat card. It shows the first gap in the platform's words, clipped
// to the card's width, and how many more there are. A click opens More Info,
// which lists every one in full. A card with no More Info to open lists them
// all here.
const LeftOutLine = ({ leftOut, onInfo }: { leftOut: string[]; onInfo?: (() => void) | null }) =>
    onInfo ? (
        <button type="button" className={styles.leftOut} data-left-out="" onClick={onInfo}>
            <span className={styles.leftOutLabel}>{leftOut[0]}</span>
            {leftOut.length > 1 && (
                <span className={styles.leftOutMore}>+{leftOut.length - 1} more</span>
            )}
        </button>
    ) : (
        <div className={styles.leftOutAll} data-left-out="">
            {[...new Set(leftOut)].map((text) => (
                <p key={text} className={styles.leftOut}>
                    {text}
                </p>
            ))}
        </div>
    );

/** That the card's data may not be the latest, in words after the caution's dot. */
export const StaleLine = ({ children }: { children: string }) => (
    <p className={styles.staleLine}>
        <LiveDot stale />
        <span>{children}</span>
    </p>
);

type CardChromeProps = {
    source?: string;
    info?: CardInfo;
    onInfo?: (() => void) | null;
    note?: string;
    staleLine?: string;
};

// The card's foot holds what its data leaves out (`info.leftOut`), then that
// it may not be the latest, then the bar, then the user's note.
const CardChrome = ({ note, staleLine, ...bar }: CardChromeProps) => {
    const leftOut = faceCaveatsOf(bar.info);

    return leftOut.length > 0 || staleLine || note ? (
        <div className={styles.foot}>
            {leftOut.length > 0 && <LeftOutLine leftOut={leftOut} onInfo={bar.onInfo} />}
            {staleLine && <StaleLine>{staleLine}</StaleLine>}
            <ChromeBar {...bar} />
            {note && <NoteLine note={note} />}
        </div>
    ) : (
        <ChromeBar {...bar} />
    );
};

// The source, and Built with on the right.
const ChromeBar = ({ source, info, onInfo }: Omit<CardChromeProps, 'note' | 'staleLine'>) => (
    <div className={styles.chrome}>
        <span className={styles.chromeTags}>
            {!onInfo ? (
                <PlainSource source={source} info={info} />
            ) : info ? (
                <SourceLine info={info} onInfo={onInfo} />
            ) : (
                <InfoTag label="Source Name" content={source} />
            )}
        </span>
        <BuiltWithMark />
    </div>
);

export default CardChrome;
