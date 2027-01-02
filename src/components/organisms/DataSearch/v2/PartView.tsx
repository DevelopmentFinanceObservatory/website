'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import classNames from 'classnames';
import {
    createContext,
    Fragment,
    use,
    useEffect,
    useEffectEvent,
    useId,
    useRef,
    useState,
    type ReactNode,
} from 'react';

import styles from '../DataSearch.module.scss';
import DepartureList, { type DepartureItem } from '../DepartureList';
import { usePlaceCatalogue } from '../SearchAnswer';
import {
    focusMenuItself,
    NoFilterMatch,
    OptionFilterBar,
    OptionFilterInput,
    OptionRow,
    SlotMenu,
    stopMenuFieldTypeahead,
} from '../SlotMenu';

import { AboutAnswer } from './AboutAnswer';
import partStyles from './AnswerParts.module.scss';
import { DatasetPanel } from './DatasetPanel';
import { YearsMenu } from './YearsMenu';

import Button from '@/components/atoms/Button/Button';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { calloutScopeLine, type SearchCatalogue } from '@/lib/search/catalogue';
import { filterOptionsByQuery, shouldShowOptionFilter } from '@/lib/search/pickerState';
import { problemText } from '@/lib/search/problemText';
import type { EditKind } from '@/lib/search/searchEvents';
import {
    canRetry,
    canRetryPreview,
    isFinal,
    type PartAction,
    type PreviewRows,
    type RunFailure,
} from '@/lib/search/v2/run';
import type { Part, SpecId, Token, TokenSegment } from '@/lib/search/v2/types';
import {
    type OptionPickerState,
    type ReadOptions,
    useOptionPicker,
} from '@/lib/search/v2/useOptionPicker';
import {
    alsoAvailable,
    axisTitle,
    openLines,
    placedAxes,
    tokenAxes,
    activeBaseYears,
    BASE_YEAR_ROLE,
    type Callout,
    type CalloutCatalogue,
    type PreviewPage,
    calloutChoices,
    candidateCards,
    type CandidateCard,
    CURRENCY_ROLE,
    type CurrencyRow,
    activePrices,
    currencyRows,
    editKindOf,
    type EntityRole,
    isEntityRole,
    looseMatch,
    measureMenu,
    noDataCallout,
    partLabels,
    type PickerRole,
    pickerClearAction,
    pickerCurrent,
    emptyFilterNote,
    pickerOptions,
    pickerRole,
    partTotal,
    previewTable,
    datasetScope,
    type ScopeAxis,
    scopeOptions,
    sentenceBlocks,
    type UnitPrices,
    type ViewAction,
    type ViewEntry,
    whyRows,
} from '@/lib/search/v2/view';
import { savedEditNotices } from '@/lib/search/v2/warnings';
import { isWithdrawn, WITHDRAWN_TEXT } from '@/lib/search/withdrawn';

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

/** The answer's own scope options on one axis, as menu rows. */
const ScopeRows = ({ axis, onAct }: { axis: ScopeAxis; onAct: ActV2 }) =>
    axis.options.map((option) => (
        <DropdownMenu.Item
            key={option.key}
            asChild
            disabled={!option.action}
            onSelect={() => {
                if (option.action) onAct(option.action, editKindOf(option.action));
            }}
        >
            <OptionRow
                checked={option.active}
                muted={!option.available}
                meta={option.years}
                detail={
                    option.available
                        ? (option.rateGap ?? option.about)
                        : 'Not available for this data'
                }
            >
                {option.label}
            </OptionRow>
        </DropdownMenu.Item>
    ));

/** The measure token's menu: the other measures, the kind of payment and the
 *  flows counted where the answer gives a choice (`axes`), and the nearest
 *  readings with data. The related measures are under "Also available". */
const MeasureMenu = ({
    part,
    label,
    axes,
    onAct,
}: {
    part: Part;
    label: string;
    axes: ScopeAxis[];
    onAct: ActV2;
}) => {
    const menu = measureMenu(part);
    const empty = menu.measures.length === 0 && menu.nearest.length === 0 && axes.length === 0;

    if (empty) return <span>{label}</span>;

    return (
        <SlotMenu label={label} title="Measure" ariaLabel={`Measure: ${label}`}>
            <EntryRows entries={menu.measures} editKind="measure" onAct={onAct} />
            {axes.map((axis) => (
                <Fragment key={axis.axis}>
                    <MenuHeading>{axisTitle(axis.axis)}</MenuHeading>
                    <ScopeRows axis={axis} onAct={onAct} />
                </Fragment>
            ))}
            {menu.nearest.length > 0 && <MenuHeading>Nearest with data</MenuHeading>}
            <EntryRows entries={menu.nearest} editKind="dataset" onAct={onAct} />
        </SlotMenu>
    );
};

/** A scope token's menu: the answer's own scope options on the token's
 *  axis. */
const ScopeMenu = ({ axis, label, onAct }: { axis: ScopeAxis; label: string; onAct: ActV2 }) => (
    <SlotMenu
        label={label}
        title={axisTitle(axis.axis)}
        ariaLabel={`${axisTitle(axis.axis)}: ${label}`}
    >
        <ScopeRows axis={axis} onAct={onAct} />
    </SlotMenu>
);

const ROLE_TITLES: Record<EntityRole, string> = {
    provider: 'Provider',
    recipient: 'Recipient',
    place: 'Place',
};

const ROLE_PLURALS: Record<EntityRole, string> = {
    provider: 'providers',
    recipient: 'recipients',
    place: 'places',
};

// A constraint slot's picker, whose role is the slot's property id.
const SLOT_TITLE = 'Options';
const SLOT_PLURAL = 'options';

/** Whether the search page's reader is signed out, for the limits its refusals name. */
export const SearchGuestContext = createContext(false);

const PickerFailureText = ({ failure }: { failure: RunFailure }) => {
    const guest = use(SearchGuestContext);
    const fallback = 'The options could not be read.';

    return failure.kind === 'problem'
        ? problemText(failure.problem, { fallback, guest })
        : fallback;
};

/** Why a picker's options could not be read, with Retry where the same read
 *  can succeed. */
const PickerFailure = ({ failure, onRetry }: { failure: RunFailure; onRetry: () => void }) => (
    <div className={styles.slotFailed}>
        <p className={styles.slotNote} role="alert">
            <PickerFailureText failure={failure} />
        </p>
        {canRetry(failure) && (
            <Button
                variant="bordered"
                small
                data-menu-field="field"
                onClick={onRetry}
                onKeyDown={stopMenuFieldTypeahead}
            >
                Retry
            </Button>
        )}
    </div>
);

/** Keeps the keyboard in the menu: when a change of `shown` takes the focused
 *  row or button away, the menu itself takes the focus, on none of its rows
 *  (focusMenuItself). An effect, since Radix lists the removed rows until its
 *  own have run. */
const MenuFocus = ({ shown }: { shown: string | null }) => {
    const anchor = useRef<HTMLSpanElement>(null);
    const before = useRef(shown);

    useEffect(() => {
        if (before.current === shown) return;

        before.current = shown;

        const menu = anchor.current?.closest<HTMLElement>('[role="menu"]');

        if (menu && menu.ownerDocument.activeElement === menu.ownerDocument.body) {
            focusMenuItself(menu);
        }
    }, [shown]);

    return <span ref={anchor} hidden />;
};

/** What a picker shows until its first page is in: why the read failed, the
 *  answer's own options (`seed`), and `checking` while it is read. The rows
 *  stay mounted from one phase to the other, so a focused one keeps the
 *  focus. */
const PickerWait = ({
    picker,
    seed,
    checking,
    onAct,
}: {
    picker: Pick<OptionPickerState, 'phase' | 'failure'> & { load: () => void };
    seed: ScopeAxis | null;
    checking: string;
    onAct: ActV2;
}) => {
    const loading = picker.phase === 'loading';
    const failed = picker.phase === 'failed';

    return (
        <>
            {failed && picker.failure && (
                <PickerFailure failure={picker.failure} onRetry={picker.load} />
            )}
            {(loading || failed) && seed && <ScopeRows axis={seed} onAct={onAct} />}
            {loading && <p className={styles.slotNote}>{checking}</p>}
            <MenuFocus shown={picker.phase} />
        </>
    );
};

/**
 * A role token's picker: the role's options for the part's dataset, read from
 * route 7 when the menu opens, with More for the next page and a filter over
 * the loaded options past pickerState's threshold. The option the part reads
 * now is checked and listed first. While the first page is read, the answer's
 * own scope options on the token's axis show in its place, and below the
 * reason when it cannot be: after a refusal that stands, only those that name
 * another dataset (datasetScope). An entity role is a multi-select: a row posts the
 * edit route 7 gives it, `add` on an entity the role does not bind and
 * `remove` on one it binds, and Clear posts the page's `clear` edit. Any other
 * role's pick posts its `set` edit. A row or Clear route 7 gives no edit shows
 * disabled and muted.
 */
const RolePicker = ({
    part,
    dataset,
    role,
    token,
    seed,
    options,
    onAct,
}: {
    part: Part;
    dataset: SpecId;
    role: PickerRole;
    token: Token;
    seed: ScopeAxis | null;
    options: ReadOptions;
    onAct: ActV2;
}) => {
    const picker = useOptionPicker({ options, dataset, role });
    const [filter, setFilter] = useState('');
    const label = token.text ?? '';
    const title = isEntityRole(role) ? ROLE_TITLES[role] : SLOT_TITLE;
    const plural = isEntityRole(role) ? ROLE_PLURALS[role] : SLOT_PLURAL;
    const singular = isEntityRole(role) ? role : 'option';
    const rows = pickerOptions(
        role,
        picker.items,
        pickerCurrent(part, role, token),
        partLabels(part, token),
    );
    const showFilter = shouldShowOptionFilter(rows.length);
    const shown = showFilter ? filterOptionsByQuery(rows, filter, (row) => row.label) : rows;
    const clearAction = pickerClearAction(picker.clear);
    const note = emptyFilterNote(shown, picker);

    return (
        <SlotMenu
            label={label}
            title={title}
            ariaLabel={`${title}: ${label.trim()}`}
            onOpenChange={(open) => {
                if (open) picker.load();
            }}
        >
            <PickerWait
                picker={picker}
                seed={seed && picker.failure && isFinal(picker.failure) ? datasetScope(seed) : seed}
                checking={`Checking ${plural} with data…`}
                onAct={onAct}
            />
            {picker.phase === 'ready' && rows.length === 0 && !picker.next && (
                <p className={styles.slotNote}>No {plural} are available for this dataset.</p>
            )}
            {picker.phase === 'ready' && isEntityRole(role) && (
                <DropdownMenu.Item
                    asChild
                    disabled={!clearAction}
                    onSelect={() => {
                        if (clearAction) onAct(clearAction, 'slot');
                    }}
                >
                    <OptionRow muted={!clearAction}>Clear {plural}</OptionRow>
                </DropdownMenu.Item>
            )}
            {picker.phase === 'ready' && rows.length > 0 && (
                <>
                    {showFilter && (
                        <OptionFilterBar count={{ shown: shown.length, total: rows.length }}>
                            <OptionFilterInput
                                value={filter}
                                onChange={(text) => {
                                    setFilter(text);
                                    if (text.trim()) picker.readAll();
                                }}
                                label={`Filter listed ${plural}`}
                            />
                        </OptionFilterBar>
                    )}
                    <div className={styles.placeList}>
                        {shown.map((row) => (
                            <DropdownMenu.Item
                                key={row.key}
                                asChild
                                disabled={!row.action}
                                onSelect={() => {
                                    if (row.action) onAct(row.action, 'slot');
                                }}
                            >
                                <OptionRow
                                    checked={row.current || undefined}
                                    pinned={row.current}
                                    muted={!row.action && !row.current}
                                    meta={row.meta}
                                    detail={row.detail}
                                >
                                    {row.label}
                                </OptionRow>
                            </DropdownMenu.Item>
                        ))}
                        {note === 'reading' && (
                            <p className={styles.slotNote} role="status">
                                Checking every {singular}…
                            </p>
                        )}
                        {note === 'no_match' && <NoFilterMatch />}
                    </div>
                </>
            )}
            {picker.phase === 'ready' && picker.failure && (
                <p className={styles.slotNote} role="alert">
                    <PickerFailureText failure={picker.failure} />
                </p>
            )}
            {picker.phase === 'ready' && picker.next && (
                <DropdownMenu.Item
                    asChild
                    disabled={picker.loadingMore}
                    onSelect={(event) => {
                        event.preventDefault();
                        picker.more();
                    }}
                >
                    <OptionRow>{picker.loadingMore ? 'Loading more…' : 'More'}</OptionRow>
                </DropdownMenu.Item>
            )}
        </SlotMenu>
    );
};

const PRICE_SWITCH: Record<UnitPrices, string> = { current: 'Current', constant: 'Constant' };

/**
 * One currency's base years at constant prices: route 7's `axis=base_year`
 * for the currency, read when the list opens, each row posting the edit
 * route 7 gives for that year. Back returns to the currencies.
 */
const BaseYearList = ({
    dataset,
    currency,
    options,
    onBack,
    onAct,
}: {
    dataset: SpecId;
    currency: CurrencyRow;
    options: ReadOptions;
    onBack: () => void;
    onAct: ActV2;
}) => {
    const years = useOptionPicker({
        options,
        dataset,
        role: BASE_YEAR_ROLE,
        currency: currency.code,
    });
    const loadYears = useEffectEvent(() => years.load());

    useEffect(() => loadYears(), []);

    const rows = pickerOptions(BASE_YEAR_ROLE, years.items, activeBaseYears(years.items));

    return (
        <>
            <DropdownMenu.Item
                asChild
                onSelect={(event) => {
                    event.preventDefault();
                    onBack();
                }}
            >
                <OptionRow>← {currency.label}</OptionRow>
            </DropdownMenu.Item>
            {currency.baseYears && (
                <p className={styles.slotNote}>Base years are {currency.baseYears}.</p>
            )}
            {years.phase === 'loading' && <p className={styles.slotNote}>Checking base years…</p>}
            {years.failure && years.phase === 'failed' && (
                <PickerFailure failure={years.failure} onRetry={years.load} />
            )}
            {years.failure && years.phase === 'ready' && (
                <p className={styles.slotNote} role="alert">
                    <PickerFailureText failure={years.failure} />
                </p>
            )}
            <MenuFocus shown={years.phase} />
            {rows.map((row) => (
                <DropdownMenu.Item
                    key={row.key}
                    asChild
                    disabled={!row.action}
                    onSelect={() => {
                        if (row.action) onAct(row.action, 'slot');
                    }}
                >
                    <OptionRow
                        checked={row.current || undefined}
                        pinned={row.current}
                        muted={!row.action && !row.current}
                        meta={row.meta}
                    >
                        {row.label}
                    </OptionRow>
                </DropdownMenu.Item>
            ))}
            {years.phase === 'ready' && years.next && (
                <DropdownMenu.Item
                    asChild
                    disabled={years.loadingMore}
                    onSelect={(event) => {
                        event.preventDefault();
                        years.more();
                    }}
                >
                    <OptionRow>{years.loadingMore ? 'Loading more…' : 'More'}</OptionRow>
                </DropdownMenu.Item>
            )}
        </>
    );
};

/**
 * A unit token's picker: the currencies route 7 (`axis=currency`) lists
 * for the part's dataset, read when the menu opens, at the price basis the
 * switch shows. A currency row posts the edit route 7 gives for it at that
 * basis; the unit in force shows checked, and one route 7 gives no edit
 * for shows muted. The picker opens on the unit in force's price basis. At
 * constant prices a currency with more than one base year opens
 * its base years (BaseYearList). While the first page is read, and below the
 * reason when it cannot be, the answer's own unit scope options show.
 */
const CurrencyPicker = ({
    dataset,
    token,
    seed,
    options,
    onAct,
}: {
    dataset: SpecId;
    token: Token;
    seed: ScopeAxis | null;
    options: ReadOptions;
    onAct: ActV2;
}) => {
    const picker = useOptionPicker({ options, dataset, role: CURRENCY_ROLE });
    const [picked, setPicked] = useState<UnitPrices | null>(null);
    const [filter, setFilter] = useState('');
    const [yearsOf, setYearsOf] = useState<CurrencyRow | null>(null);
    const label = token.text ?? '';
    const prices = picked ?? activePrices(picker.items);
    const rows = currencyRows(picker.items, prices);
    const shown = filterOptionsByQuery(rows, filter, (row) => `${row.label} ${row.code}`);

    return (
        <SlotMenu
            label={label}
            title="Unit"
            ariaLabel={`Unit: ${label.trim()}`}
            onOpenChange={(open) => {
                if (open) picker.load();
                else setYearsOf(null);
            }}
        >
            <PickerWait picker={picker} seed={seed} checking="Checking currencies…" onAct={onAct} />
            <MenuFocus shown={yearsOf?.code ?? null} />
            {picker.phase === 'ready' && yearsOf && (
                <BaseYearList
                    dataset={dataset}
                    currency={yearsOf}
                    options={options}
                    onBack={() => setYearsOf(null)}
                    onAct={onAct}
                />
            )}
            {picker.phase === 'ready' && !yearsOf && (
                <>
                    <div className={styles.unitGroup}>
                        <div className={styles.unitSwitch} role="group" aria-label="Prices">
                            {(['current', 'constant'] as const).map((basis) => (
                                <button
                                    key={basis}
                                    type="button"
                                    className={classNames(
                                        styles.unitSwitchOption,
                                        prices === basis && styles.unitSwitchOptionOn,
                                    )}
                                    aria-pressed={prices === basis}
                                    data-menu-field="field"
                                    onClick={() => setPicked(basis)}
                                    onKeyDown={stopMenuFieldTypeahead}
                                >
                                    {PRICE_SWITCH[basis]}
                                </button>
                            ))}
                        </div>
                    </div>
                    <OptionFilterBar count={{ shown: shown.length, total: rows.length }}>
                        <OptionFilterInput
                            value={filter}
                            onChange={setFilter}
                            label="Filter currencies by name or code"
                        />
                    </OptionFilterBar>
                    <div className={styles.placeList}>
                        {shown.map((row) => (
                            <DropdownMenu.Item
                                key={row.key}
                                asChild
                                disabled={!row.action && !row.otherYears}
                                onSelect={(event) => {
                                    if (row.otherYears) {
                                        event.preventDefault();
                                        setYearsOf(row);
                                    } else if (row.action) {
                                        onAct(row.action, 'slot');
                                    }
                                }}
                            >
                                <OptionRow
                                    checked={row.active || undefined}
                                    pinned={row.active}
                                    muted={!row.action && !row.active}
                                    meta={row.meta}
                                    detail={row.detail}
                                >
                                    {row.label}
                                </OptionRow>
                            </DropdownMenu.Item>
                        ))}
                        {rows.length > 0 && emptyFilterNote(shown, picker) === 'no_match' && (
                            <NoFilterMatch />
                        )}
                    </div>
                    {rows.length === 0 && !picker.next && (
                        <p className={styles.slotNote}>
                            {picker.items.length === 0
                                ? 'This dataset converts to no other currency.'
                                : `No currency converts this dataset at ${prices} prices.`}
                        </p>
                    )}
                    {picker.failure && (
                        <p className={styles.slotNote} role="alert">
                            <PickerFailureText failure={picker.failure} />
                        </p>
                    )}
                    {picker.next && (
                        <DropdownMenu.Item
                            asChild
                            disabled={picker.loadingMore}
                            onSelect={(event) => {
                                event.preventDefault();
                                picker.more();
                            }}
                        >
                            <OptionRow>{picker.loadingMore ? 'Loading more…' : 'More'}</OptionRow>
                        </DropdownMenu.Item>
                    )}
                </>
            )}
        </SlotMenu>
    );
};

/** One run of the sentence's tokens, each that has a choice as a menu and any
 *  other as its words. Every menu but a unit or source token's scope options
 *  needs the part's dataset, so only a definite part has it. */
const TokenRun = ({
    part,
    tokens,
    axes,
    options,
    onAct,
}: {
    part: Part;
    tokens: Token[];
    axes: ScopeAxis[];
    options: ReadOptions;
    onAct: ActV2;
}) => {
    // A withdrawn part's sentence is plain text: its menus state counts.
    if (isWithdrawn(part)) {
        return tokens.map((token, index) => <span key={index}>{token.text}</span>);
    }

    return tokens.map((token, index) => {
        const own = tokenAxes(token, axes);
        const [axis] = own;
        const role = pickerRole(token);

        if (token.kind === 'measure' && part.status === 'definite') {
            return (
                <MeasureMenu key={index} part={part} label={token.text} axes={own} onAct={onAct} />
            );
        }

        if (token.kind === 'period' && part.status === 'definite') {
            return (
                <YearsMenu
                    key={index}
                    part={part}
                    token={token}
                    onPick={(action) => onAct(action, editKindOf(action))}
                />
            );
        }

        if (token.kind === 'unit' && part.status === 'definite' && axis) {
            return (
                <CurrencyPicker
                    key={index}
                    dataset={part.dataset.id}
                    token={token}
                    seed={axis}
                    options={options}
                    onAct={onAct}
                />
            );
        }

        if (role && part.status === 'definite') {
            return (
                <RolePicker
                    key={index}
                    part={part}
                    dataset={part.dataset.id}
                    role={role}
                    token={token}
                    seed={null}
                    options={options}
                    onAct={onAct}
                />
            );
        }

        if (axis) {
            return <ScopeMenu key={index} axis={axis} label={token.text} onAct={onAct} />;
        }

        return <span key={index}>{token.text}</span>;
    });
};

/** The class each segment's block takes: the heading is the part's heading. */
const SEGMENT_CLASS: Record<Exclude<TokenSegment, 'heading'>, string | undefined> = {
    coverage: styles.coverageLead,
    byline: styles.byline,
    departure: styles.byline,
    assumption: styles.assumptions,
};

/** Whether the part's sentence is a line under the reader's own question, which
 *  is the heading: the sentence of a choice between readings, or none. */
const plainSentence = (part: Part, prefix: string | null): boolean =>
    !prefix &&
    (part.status === 'candidates' ||
        (part.status !== 'definite' && sentenceBlocks(part).length === 0));

/**
 * The part's sentence, drawn from its tokens alone: each run of one segment
 * (sentenceBlocks) as a block, the heading after the part's question when the
 * answer has several, every other run as a paragraph in sentence order. A
 * departure run is left out where the part lists its departures, each with its
 * Change. A part with no tokens shows its sentence, else its question, as the
 * heading.
 */
const PartSentence = ({
    part,
    prefix,
    heading: Heading,
    options,
    onAct,
}: {
    part: Part;
    prefix: string | null;
    heading: 'h1' | 'h2';
    options: ReadOptions;
    onAct: ActV2;
}) => {
    const listed = (part.departures?.length ?? 0) > 0;
    const blocks = sentenceBlocks(part).filter(({ segment }) => segment !== 'departure' || !listed);
    const axes = scopeOptions(part);
    const lead = prefix && `${prefix}: `;

    if (plainSentence(part, prefix)) {
        return part.sentence && <p className={styles.stepsLine}>{part.sentence}</p>;
    }

    if (blocks.length === 0) {
        return (
            <Heading className={styles.sentence}>
                {lead}
                {part.sentence ?? part.question}
            </Heading>
        );
    }

    const firstHeading = blocks.findIndex((block) => block.segment === 'heading');

    return blocks.map((block, index) => {
        const run = (
            <TokenRun
                part={part}
                tokens={block.tokens}
                axes={axes}
                options={options}
                onAct={onAct}
            />
        );

        if (block.segment === 'heading') {
            return (
                <Heading key={index} className={styles.sentence} data-segment="heading">
                    {index === firstHeading && lead}
                    {run}
                </Heading>
            );
        }

        return (
            <p key={index} className={SEGMENT_CLASS[block.segment]} data-segment={block.segment}>
                {run}
            </p>
        );
    });
};

/** The whole catalogue the page was served with (DataSearchV2's
 *  `catalogue`), which a catalogue callout with no place shows. */
export const SearchCatalogueContext = createContext<SearchCatalogue | null>(null);

/** A catalogue question's callout: what DFO holds, with each example as a
 *  question to ask, and a link to every source. At the place the refusal
 *  names, the place's catalogue read on the client, as the v1 starting point
 *  reads `?place=`; with no place, the whole catalogue the page was served
 *  with, its counts and examples, as the v1 starting point shows them. */
const CatalogueCallout = ({
    catalogue,
    detail,
    next,
    onAct,
}: {
    catalogue: CalloutCatalogue;
    detail: string | null;
    next: React.ReactNode;
    onAct: ActV2;
}) => {
    const { placeCatalogue, pending } = usePlaceCatalogue(catalogue.place, 2);
    const whole = use(SearchCatalogueContext);
    const shown = catalogue.place ? placeCatalogue : whole;
    const asks = (shown?.examples ?? []).map((example) => ({
        text: example.text,
        action: { kind: 'ask', request: { question: example.text } } satisfies ViewAction,
    }));

    return (
        <div className={styles.callout} data-place={catalogue.place ?? undefined}>
            <p className={styles.calloutTitle}>
                {catalogue.place ? 'Here is what DFO holds there' : 'Here is what DFO holds'}
            </p>
            {detail && <p className={styles.calloutText}>{detail}</p>}
            {pending ? (
                <p className={styles.stepsLine} aria-live="polite">
                    Reading the catalogue…
                </p>
            ) : (
                <p className={styles.scopeLine}>
                    {calloutScopeLine(catalogue.place, whole, placeCatalogue)}
                </p>
            )}
            {asks.length > 0 && (
                <div className={styles.cards}>
                    {asks.map(({ text, action }, index) => (
                        <button
                            key={text}
                            type="button"
                            className={styles.card}
                            style={{ '--i': index } as React.CSSProperties}
                            onClick={() => onAct(action, editKindOf(action))}
                        >
                            <span className={styles.cardTitle}>{text}</span>
                        </button>
                    ))}
                </div>
            )}
            {next}
            <Button
                variant="plain"
                icon="arrow"
                className={styles.quietAction}
                href="/data/sources"
            >
                See every source
            </Button>
        </div>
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
    const cards = (entries: ViewEntry[]) => (
        <div className={styles.cards}>
            {entries.map((entry, index) => (
                <button
                    key={entry.key}
                    type="button"
                    className={styles.card}
                    style={{ '--i': index } as React.CSSProperties}
                    onClick={() => onAct(entry.action, editKindOf(entry.action))}
                >
                    <span className={styles.cardTitle}>{entry.label}</span>
                    {entry.detail && <span className={styles.cardMeta}>{entry.detail}</span>}
                </button>
            ))}
        </div>
    );

    // Every group the refusal offers shows: its lead group under the
    // callout's title, the others after it.
    const { lead, more } = calloutChoices(callout);
    const others = more.length > 0 && cards(more);

    if (callout.kind === 'choose') {
        return (
            <div className={styles.cardsBlock}>
                <p className={styles.cardsTitle}>Choose a Match</p>
                {cards(lead)}
                {others}
            </div>
        );
    }

    if (callout.kind === 'change') {
        return (
            <div className={styles.callout}>
                <p className={styles.calloutTitle}>Close, but not quite…</p>
                {callout.detail && <p className={styles.calloutText}>{callout.detail}</p>}
                {cards(lead)}
                {others}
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
                {cards(lead)}
                {others}
            </div>
        );
    }

    if (callout.kind === 'catalogue' && callout.catalogue) {
        return (
            <CatalogueCallout
                catalogue={callout.catalogue}
                detail={callout.detail}
                next={
                    lead.length > 0 || others ? (
                        <>
                            {lead.length > 0 && cards(lead)}
                            {others}
                        </>
                    ) : null
                }
                onAct={onAct}
            />
        );
    }

    return (
        <div className={styles.callout}>
            <p className={styles.calloutTitle}>This needs more than a dataset query…</p>
            {callout.detail && <p className={styles.calloutText}>{callout.detail}</p>}
            {lead.length > 0 && cards(lead)}
            {others}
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
                    {card.withdrawn && <p className={styles.cardMeta}>{WITHDRAWN_TEXT}</p>}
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

const previewFailureText = (failure: RunFailure, guest: boolean): string => {
    if (failure.kind === 'problem') {
        return problemText(failure.problem, { fallback: 'The rows could not be read.', guest });
    }

    if (failure.code === 'building') {
        return 'This version is still being built. Try again in a minute.';
    }

    if (failure.code === 'timeout') return 'The rows took too long to read.';

    return 'The rows could not be read.';
};

/** The rows of the part's version (route 8, then route 11): a control that asks
 *  for them where the page does not read them by itself, a loading line, the
 *  failure, with a control that asks again where that can help
 *  (canRetryPreview), or the table. */
const PreviewRowsTable = ({
    preview,
    total,
    onPreview,
}: {
    preview: PreviewRows | undefined;
    /** what the part's whole result holds */
    total: PreviewPage['total'];
    onPreview: () => void;
}) => {
    const guest = use(SearchGuestContext);

    if (preview?.phase === 'ready') {
        const { rows, summary } = preview;
        const whole = rows.next_page_token === undefined;

        return (
            <PreviewGrid
                rows={{
                    ...rows,
                    total: {
                        ...total,
                        dimensions: [...(total?.dimensions ?? []), ...(summary.dimensions ?? [])],
                    },
                }}
                count={whole ? rows.items.length : (summary.coverage?.rows ?? null)}
            />
        );
    }

    return (
        <div className={styles.results}>
            <p className={styles.resultsTitle}>Results Preview</p>
            {!preview && (
                <div className={styles.resultsEmpty}>
                    <Button variant="outline" small onClick={onPreview}>
                        Show the newest rows
                    </Button>
                </div>
            )}
            {preview?.phase === 'loading' && (
                <p className={styles.resultsEmpty} role="status">
                    Reading the rows…
                </p>
            )}
            {preview?.phase === 'failed' && (
                <>
                    <p className={styles.resultsEmpty} role="alert">
                        {previewFailureText(preview.failure, guest)}
                    </p>
                    {canRetryPreview(preview.failure) && (
                        <Button variant="outline" small onClick={onPreview}>
                            Try again
                        </Button>
                    )}
                </>
            )}
        </div>
    );
};

// Phone: a little air past the widest cell of each column, as SearchTable.
const PHONE_CELL_PAD = 12;

const ROWS_A_TIME = 10;

const countFormat = new Intl.NumberFormat('en-US');

/** A version's first rows in SearchTable's markup: the sticky head outside
 *  the scroll box, which follows the rows' sideways scroll, and on a phone a
 *  hidden copy of the head inside it, so the measured column template fits
 *  the labels as well as the cells. With `count`, how many rows the version
 *  holds (null when unknown), the rows show ten at a time. */
export const PreviewGrid = ({ rows, count }: { rows: PreviewPage; count?: number | null }) => {
    const table = previewTable(rows);
    const [limit, setLimit] = useState(ROWS_A_TIME);
    const shown = count === undefined ? table.rows : table.rows.slice(0, limit);
    const phone = useIsPhone();
    const bodyRef = useRef<HTMLDivElement>(null);
    const headRef = useRef<HTMLDivElement>(null);
    const [phoneTemplate, setPhoneTemplate] = useState<string | null>(null);

    useEffect(() => {
        const body = bodyRef.current;

        if (!phone || !body) {
            setPhoneTemplate(null);

            return;
        }

        const measure = () => {
            const widths: number[] = [];
            const range = document.createRange();

            body.querySelectorAll<HTMLElement>('[data-col]').forEach((cell) => {
                const col = Number(cell.dataset.col);

                range.selectNodeContents(cell);
                widths[col] = Math.max(widths[col] ?? 0, range.getBoundingClientRect().width);
            });

            if (widths.length) {
                setPhoneTemplate(
                    widths.map((w) => `minmax(${Math.ceil(w) + PHONE_CELL_PAD}px, 1fr)`).join(' '),
                );
            }
        };
        const observer = new ResizeObserver(measure);

        measure();
        observer.observe(body);

        return () => observer.disconnect();
    }, [phone, rows, limit]);

    const syncHead = () => {
        if (headRef.current && bodyRef.current) {
            headRef.current.style.translate = `${-bodyRef.current.scrollLeft}px 0`;
        }
    };

    if (table.rows.length === 0) {
        return (
            <div className={styles.results}>
                <p className={styles.resultsTitle}>Results Preview</p>
                <p className={styles.resultsEmpty}>This version holds no rows.</p>
            </div>
        );
    }

    const gridTemplate = {
        gridTemplateColumns:
            phone && phoneTemplate
                ? phoneTemplate
                : `repeat(${table.columns.length}, minmax(0, 1fr))`,
    };
    const title =
        count !== undefined
            ? `Results Preview ${shown.length}${count === null ? '' : ` of ${countFormat.format(count)}`}`
            : table.more
              ? `Results Preview, first ${shown.length} rows`
              : `Results Preview, ${shown.length} ${shown.length === 1 ? 'row' : 'rows'}`;
    const valueClass = (key: string) => (key === 'value' ? styles.usd : undefined);

    return (
        <div className={styles.results}>
            <p className={styles.resultsTitle}>{title}</p>
            <div className={styles.table}>
                <div className={styles.tableHeadStick}>
                    <div
                        ref={headRef}
                        className={classNames(styles.tableRow, styles.tableHead)}
                        style={gridTemplate}
                    >
                        {table.columns.map((column) => (
                            <span key={column.key} className={valueClass(column.key)}>
                                {column.label}
                            </span>
                        ))}
                    </div>
                </div>
                <div ref={bodyRef} className={styles.tableBody} onScroll={syncHead}>
                    {phone && (
                        <div
                            className={classNames(styles.tableRow, styles.tableHeadGhost)}
                            style={gridTemplate}
                            aria-hidden="true"
                        >
                            {table.columns.map((column, col) => (
                                <span key={column.key} data-col={col}>
                                    {column.label}
                                </span>
                            ))}
                        </div>
                    )}
                    {shown.map((cells, row) => (
                        <div key={row} className={styles.tableRow} style={gridTemplate}>
                            {cells.map((cell, col) => (
                                <span
                                    key={table.columns[col]?.key ?? col}
                                    data-col={col}
                                    className={valueClass(table.columns[col]?.key ?? '')}
                                >
                                    {cell}
                                </span>
                            ))}
                        </div>
                    ))}
                </div>
            </div>
            {count !== undefined &&
                (shown.length < table.rows.length ? (
                    <div className={partStyles.more}>
                        <Button variant="outline" onClick={() => setLimit(limit + ROWS_A_TIME)}>
                            Load more
                        </Button>
                    </div>
                ) : (
                    table.more && (
                        <p className={styles.resultsEmpty}>
                            These are the newest {countFormat.format(table.rows.length)} rows.
                            Download the file for the rest.
                        </p>
                    )
                ))}
        </div>
    );
};

const actionNote = (action: PartAction | undefined, guest: boolean): string | null => {
    if (action?.phase === 'loading') return 'Updating this part…';
    if (action?.phase === 'failed') {
        return action.failure.kind === 'problem'
            ? problemText(action.failure.problem, { fallback: 'This change failed.', guest })
            : 'This change failed.';
    }

    return null;
};

const AlsoAvailable = ({
    part,
    placed,
    onAct,
}: {
    part: Part;
    placed: ReadonlySet<string>;
    onAct: ActV2;
}) => {
    const entries = alsoAvailable(part, placed);
    const { relatedTitle } = measureMenu(part);

    if (entries.length === 0) return null;

    return (
        <div className={styles.byline}>
            <SlotMenu label="Also available" title="Also available" ariaLabel="Also available">
                {relatedTitle && <MenuHeading>{relatedTitle}</MenuHeading>}
                {entries.map((entry) => (
                    <DropdownMenu.Item
                        key={entry.key}
                        asChild
                        onSelect={() => onAct(entry.action, editKindOf(entry.action))}
                    >
                        <OptionRow meta={entry.meta} detail={entry.detail}>
                            {entry.label}
                        </OptionRow>
                    </DropdownMenu.Item>
                ))}
            </SlotMenu>
        </div>
    );
};

/** Where a part stands on the page: `inline` in the answer's own frame, a
 *  frame of its own among `several`, or the `only` data of the answer, whose
 *  sentence is the page's heading. */
export type PartPlace = 'inline' | 'several' | 'only';

/**
 * One part of a v2 answer: its sentence with a menu on each value that has a
 * choice, its notes, and its callout or candidate cards. A definite part has
 * the dataset's panel beside it, "About this answer", and the rows of its
 * version below. Any other part lists every Why row. A part whose data was
 * withdrawn has its sentence and a line that says so.
 */
export const PartView = ({
    index,
    part,
    place,
    prefix,
    lead,
    actions,
    after,
    action,
    preview,
    options,
    onPreview,
    onAct,
    onPickReading,
    onShare,
    onStudio,
    onPanelStudio,
}: {
    /** the part's place in the answer; an edited part's own `index` is the one it
     *  has in the edit's answer */
    index: number;
    part: Part;
    place: PartPlace;
    /** the part's question, when the answer has several parts */
    prefix: string | null;
    /** what stands over the sentence, in the page's own actions, and under
     *  the part, where the part is the whole answer */
    lead?: ReactNode;
    actions?: ReactNode;
    after?: ReactNode;
    action: PartAction | undefined;
    /** the rows read for the part's dataset; undefined until asked */
    preview: PreviewRows | undefined;
    /** route 7's read, for the role pickers */
    options: ReadOptions;
    /** asks for the rows of the part's dataset */
    onPreview: (dataset: SpecId) => void;
    onAct: ActV2;
    onPickReading: (card: CandidateCard) => void;
    onShare?: () => void;
    /** a callout's Studio button, and the panel's */
    onStudio?: () => void;
    onPanelStudio?: () => void;
}) => {
    const [aboutOpen, setAboutOpen] = useState(false);
    const aboutId = useId();
    const withdrawn = isWithdrawn(part);
    const held = part.status === 'definite' && !withdrawn ? part : null;
    const version = preview?.phase === 'ready' ? preview.summary : null;
    const callout = noDataCallout(part);
    const candidates = candidateCards(part);
    const note = actionNote(action, use(SearchGuestContext));
    const lines = withdrawn ? [] : held ? openLines(held) : whyRows(part);
    const why: DepartureItem[] = lines.map(({ key, text, action: lineAction }) => ({
        key,
        prefix,
        text,
        action: lineAction
            ? {
                  label: 'Change',
                  run: () => onAct(lineAction, editKindOf(lineAction)),
                  studio: false,
              }
            : null,
    }));
    const body = (
        <>
            {lead}
            {looseMatch(part) && <p className={styles.closestLead}>Closest match</p>}
            <PartSentence
                part={part}
                prefix={prefix}
                heading={place === 'only' ? 'h1' : 'h2'}
                options={options}
                onAct={onAct}
            />
            {Array.from(savedEditNotices(part.warnings), ([index, text]) => (
                <p key={index} className={styles.stepsLine} role="status">
                    {text}
                </p>
            ))}
            {note && (
                <p className={styles.stepsLine} role="status">
                    {note}
                </p>
            )}
            <DepartureList items={why} />
            {withdrawn && (
                <div className={styles.results}>
                    <p className={styles.resultsTitle}>Results Preview</p>
                    <p className={styles.resultsEmpty}>{WITHDRAWN_TEXT}</p>
                </div>
            )}
            {!withdrawn && (
                <AlsoAvailable
                    part={part}
                    placed={
                        plainSentence(part, prefix)
                            ? new Set()
                            : placedAxes(part, scopeOptions(part))
                    }
                    onAct={onAct}
                />
            )}
            {callout && <RefusalCallout callout={callout} onAct={onAct} onStudio={onStudio} />}
            {candidates && (
                <CandidateList
                    cards={candidates.cards}
                    total={candidates.total}
                    onPick={onPickReading}
                />
            )}
            {held && (
                <>
                    <div className={styles.actions}>
                        {actions}
                        <Button
                            variant="plain"
                            icon="chevron-down"
                            className={actions ? styles.quietAction : undefined}
                            data-open={aboutOpen}
                            aria-expanded={aboutOpen}
                            aria-controls={aboutId}
                            onClick={() => setAboutOpen(!aboutOpen)}
                        >
                            About this answer
                        </Button>
                    </div>
                    <div
                        id={aboutId}
                        className={classNames(
                            partStyles.accordion,
                            aboutOpen && partStyles.accordionOpen,
                        )}
                        inert={!aboutOpen}
                    >
                        <div className={partStyles.accordionInner}>
                            <AboutAnswer part={held} version={version} onAct={onAct} />
                        </div>
                    </div>
                </>
            )}
            {after}
        </>
    );

    if (place === 'inline') {
        return (
            <article
                className={partStyles.answer}
                tabIndex={-1}
                data-part={index}
                data-status={part.status}
            >
                {body}
            </article>
        );
    }

    return (
        <article
            className={classNames(partStyles.answer, place === 'several' && partStyles.part)}
            tabIndex={-1}
            data-part={index}
            data-status={part.status}
        >
            <div className={classNames(styles.hero, !held && styles.heroBare)}>
                <div className={classNames(styles.heroMain, partStyles.main)}>{body}</div>
                {held && (
                    <DatasetPanel
                        key={held.dataset.id}
                        part={held}
                        version={version}
                        onShare={onShare}
                        onStudio={onPanelStudio}
                    />
                )}
            </div>
            {held && (
                <PreviewRowsTable
                    key={held.dataset.id}
                    preview={preview}
                    total={partTotal(held)}
                    onPreview={() => onPreview(held.dataset.id)}
                />
            )}
        </article>
    );
};
