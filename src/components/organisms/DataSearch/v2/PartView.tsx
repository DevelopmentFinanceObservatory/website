'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';

import styles from '../DataSearch.module.scss';
import DepartureList, { type DepartureItem } from '../DepartureList';
import { OptionRow, SlotMenu } from '../SlotMenu';

import Button from '@/components/atoms/Button/Button';
import type { EditKind } from '@/lib/search/searchEvents';
import type { PartAction, PreviewRows } from '@/lib/search/v2/run';
import type { Part, Token } from '@/lib/search/v2/types';
import {
    alsoAvailable,
    type Callout,
    candidateCards,
    type CandidateCard,
    looseMatch,
    measureMenu,
    noDataCallout,
    previewView,
    type ScopeAxis,
    scopeOptions,
    type ViewAction,
    type ViewEntry,
    whyRows,
} from '@/lib/search/v2/view';

/** Runs a view entry's action on the part, as the kind of edit it is. */
export type ActV2 = (action: ViewAction, editKind: EditKind) => void;

const EntryRows = ({
    entries,
    editKind,
    onAct,
}: {
    entries: ViewEntry[];
    editKind: EditKind;
    onAct: ActV2;
}) =>
    entries.map((entry) => (
        <DropdownMenu.Item key={entry.key} asChild onSelect={() => onAct(entry.action, editKind)}>
            <OptionRow meta={entry.meta} detail={entry.detail}>
                {entry.label}
            </OptionRow>
        </DropdownMenu.Item>
    ));

const MenuHeading = ({ children }: { children: string }) => (
    <p className={styles.slotMenuTitle}>{children}</p>
);

/** The measure token's menu: the other measures, the related ones under
 *  their group's title, and the nearest readings with data. */
const MeasureMenu = ({ part, label, onAct }: { part: Part; label: string; onAct: ActV2 }) => {
    const menu = measureMenu(part);
    const empty =
        menu.measures.length === 0 && menu.related.length === 0 && menu.nearest.length === 0;

    if (empty) return <span>{label}</span>;

    return (
        <SlotMenu label={label} title="Measure" ariaLabel={`Measure: ${label}`}>
            <EntryRows entries={menu.measures} editKind="measure" onAct={onAct} />
            {menu.relatedTitle && <MenuHeading>{menu.relatedTitle}</MenuHeading>}
            <EntryRows entries={menu.related} editKind="dataset" onAct={onAct} />
            {menu.nearest.length > 0 && <MenuHeading>Nearest with data</MenuHeading>}
            <EntryRows entries={menu.nearest} editKind="dataset" onAct={onAct} />
        </SlotMenu>
    );
};

/**
 * A scope token's menu: the answer's own scope options on the token's axis.
 * The full list of a role's options is route 7's (useSearchRunV2's
 * `options`); this menu lists what the answer carries until a picker reads
 * that page.
 */
const ScopeMenu = ({ axis, label, onAct }: { axis: ScopeAxis; label: string; onAct: ActV2 }) => (
    <SlotMenu label={label} title={axis.axis} ariaLabel={`${axis.axis}: ${label}`}>
        {axis.options.map((option) => (
            <DropdownMenu.Item
                key={option.key}
                asChild
                disabled={!option.action}
                onSelect={() => {
                    if (option.action) onAct(option.action, 'slot');
                }}
            >
                <OptionRow
                    checked={option.active}
                    muted={!option.available}
                    meta={option.years}
                    detail={option.about}
                >
                    {option.label}
                </OptionRow>
            </DropdownMenu.Item>
        ))}
    </SlotMenu>
);

/** The scope axis a token is about: `unit:` reads the `unit` axis. */
const tokenAxis = (token: Token, axes: ScopeAxis[]): ScopeAxis | null => {
    const about = token.about?.replace(/:$/, '');

    return about ? (axes.find((axis) => axis.axis === about) ?? null) : null;
};

/** The part's sentence, its measure token and scope tokens as menus. */
const PartSentence = ({ part, onAct }: { part: Part; onAct: ActV2 }) => {
    const tokens = part.tokens ?? [];
    const axes = scopeOptions(part);

    if (tokens.length === 0) return <>{part.sentence ?? part.question}</>;

    return (
        <>
            {tokens.map((token, index) => {
                const text = token.text ?? '';
                const axis = tokenAxis(token, axes);

                if (token.kind === 'measure' && part.status === 'definite') {
                    return <MeasureMenu key={index} part={part} label={text} onAct={onAct} />;
                }

                if (axis) {
                    return <ScopeMenu key={index} axis={axis} label={text} onAct={onAct} />;
                }

                return <span key={index}>{text}</span>;
            })}
        </>
    );
};

/** A no_data, unsupported or declined refusal's callout, with SearchCards'
 *  markup. */
export const RefusalCallout = ({
    callout,
    onAct,
    onStudio,
}: {
    callout: Callout;
    onAct: ActV2;
    onStudio?: () => void;
}) => {
    const cards = (entries: ViewEntry[], editKind: EditKind) => (
        <div className={styles.cards}>
            {entries.map((entry, index) => (
                <button
                    key={entry.key}
                    type="button"
                    className={styles.card}
                    style={{ '--i': index } as React.CSSProperties}
                    onClick={() => onAct(entry.action, editKind)}
                >
                    <span className={styles.cardTitle}>{entry.label}</span>
                    {entry.detail && <span className={styles.cardMeta}>{entry.detail}</span>}
                </button>
            ))}
        </div>
    );

    if (callout.kind === 'choose') {
        return (
            <div className={styles.cardsBlock}>
                <p className={styles.cardsTitle}>Choose a Match</p>
                {cards(callout.changes, 'parsed')}
            </div>
        );
    }

    if (callout.kind === 'alternate' || callout.kind === 'readings') {
        return (
            <div className={styles.callout}>
                <p className={styles.calloutTitle}>
                    {callout.kind === 'alternate'
                        ? 'A different variable has data…'
                        : 'Other datasets have data for this'}
                </p>
                {callout.detail && <p className={styles.calloutText}>{callout.detail}</p>}
                {cards([...callout.readings, ...callout.next], 'dataset')}
            </div>
        );
    }

    return (
        <div className={styles.callout}>
            <p className={styles.calloutTitle}>This needs more than a dataset query…</p>
            {callout.detail && <p className={styles.calloutText}>{callout.detail}</p>}
            {callout.next.length > 0 && cards(callout.next, 'dataset')}
            {onStudio && (
                <Button icon="arrow" wide onClick={onStudio}>
                    Open Studio
                </Button>
            )}
        </div>
    );
};

/** A candidates part's readings, with ReadingCards' markup. */
const CandidateList = ({
    cards,
    total,
    onPick,
}: {
    cards: CandidateCard[];
    total: number;
    onPick: (card: CandidateCard) => void;
}) => (
    <div className={styles.cardsBlock}>
        <p className={styles.cardsTitle}>Choose a Reading</p>
        <p className={styles.readingsSummary}>
            {total > cards.length ? `${cards.length} of ${total} readings` : `${total} readings`}
        </p>
        <ul className={styles.cards}>
            {cards.map((card) => (
                <li key={card.key} className={styles.readingCard}>
                    <p className={styles.cardTitle}>{card.label}</p>
                    {card.reason && <p className={styles.cardMeta}>{card.reason}</p>}
                    <Button
                        variant="outline"
                        className={styles.cardRetry}
                        onClick={() => onPick(card)}
                    >
                        Use this reading
                    </Button>
                </li>
            ))}
        </ul>
    </div>
);

const actionNote = (action: PartAction | undefined): string | null => {
    if (action?.phase === 'loading') return 'Updating this part…';
    if (action?.phase === 'failed') {
        return action.failure.kind === 'problem'
            ? (action.failure.problem.detail ??
                  action.failure.problem.title ??
                  'This change failed.')
            : 'This change failed.';
    }

    return null;
};

/**
 * One part of a v2 answer: its sentence with the measure and scope menus,
 * the preview value, "Also available", the Why rows, and the part's
 * callout or candidate cards.
 */
export const PartView = ({
    part,
    prefix,
    action,
    preview,
    onAct,
    onPickReading,
    onStudio,
}: {
    part: Part;
    /** the part's question, when the answer has several parts */
    prefix: string | null;
    action: PartAction | undefined;
    preview: PreviewRows | undefined;
    onAct: ActV2;
    onPickReading: (card: CandidateCard) => void;
    onStudio?: () => void;
}) => {
    const value = part.status === 'definite' ? previewView(part.preview) : null;
    const also = alsoAvailable(part);
    const callout = noDataCallout(part);
    const candidates = candidateCards(part);
    const loose = looseMatch(part);
    const note = actionNote(action);
    const why: DepartureItem[] = whyRows(part).map((line) => {
        const lineAction = line.action;

        return {
            key: line.key,
            prefix,
            text: line.text,
            action: lineAction
                ? { label: 'Change', run: () => onAct(lineAction, 'parsed'), studio: false }
                : null,
        };
    });

    return (
        <article data-part={part.index} data-status={part.status}>
            {loose && <p className={styles.closestLead}>Closest match</p>}
            <h2 className={styles.sentence}>
                {prefix && `${prefix}: `}
                <PartSentence part={part} onAct={onAct} />
            </h2>
            {note && (
                <p className={styles.stepsLine} role="status">
                    {note}
                </p>
            )}
            {value && (
                <p className={styles.stepsLine}>
                    {[value.label, value.period].filter(Boolean).join(' · ')}
                    {': '}
                    {value.value}
                    {value.unit && ` ${value.unit}`}
                    {preview?.phase === 'ready' && ` · ${preview.rows.items.length} rows read`}
                </p>
            )}
            {also.length > 0 && (
                <SlotMenu label="Also available" title="Also available" ariaLabel="Also available">
                    <EntryRows entries={also} editKind="dataset" onAct={onAct} />
                </SlotMenu>
            )}
            <DepartureList items={why} />
            {callout && <RefusalCallout callout={callout} onAct={onAct} onStudio={onStudio} />}
            {candidates && (
                <CandidateList
                    cards={candidates.cards}
                    total={candidates.total}
                    onPick={onPickReading}
                />
            )}
        </article>
    );
};
