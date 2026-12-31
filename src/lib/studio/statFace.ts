/**
 * A stat card's face: the number, a per cent sign after it when the unit is
 * a percentage, and one muted caption under it reading "unit · price basis ·
 * period · change" ("US Dollar · constant 2023 prices · 2024 · +1.9% from
 * 2023").
 *
 * The unit arrives in one of four shapes. A string is the graph's label
 * ("US Dollar") or, where the graph names none, the raw ref ("USDollar",
 * "Percent"), which reads spaced as Search spaces it. A card saved before
 * the platform labelled units holds a currency ref ("CurrencyUSD"). A
 * structured unit names an ISO 4217 currency, its magnitude and its price
 * basis. Currency names come from Intl. A composed unit is the unit of a
 * quotient of two measures and reads "numerator per denominator", each part
 * a string, a structured unit, or a StatVar named by its label ("US Dollar
 * per Total population").
 *
 * A composed unit's magnitude and price basis sit in brackets beside the
 * part they belong to ("Euro (constant 2020 prices) per Total population"),
 * so each stays with its own part. A price basis names whose prices
 * deflated the amount where the unit says ("constant 2024 prices, donor
 * prices"), so a donor's and a recipient's amounts in one currency and base
 * year read apart.
 *
 * The value is scaled by the unit's magnitude ("441.9 in millions" is
 * 441,900,000) before it is compacted once, so the face never says "M" and
 * "millions" together. A composed unit scales by its numerator's magnitude.
 */

import type { KeyNumberWidget } from '../chat/widgets.ts';
import { spaceCamel } from '../spaceCamel.ts';
import type { PayloadChange, PayloadUnit, StructuredUnit, UnitPart } from './payload.ts';
import { formatPeriod } from './period.ts';

/** The raw headline a stat card is drawn from. A card sketched from an
 *  older payload has no period. */
export type StatValue = {
    value: number;
    period?: string;
    unit?: PayloadUnit;
    change?: PayloadChange;
};

export type StatFace = {
    // The number as the card prints it: "23.4M", "441.9", "12.3".
    amount: string;
    // Set lighter after the number: "%" for a percentage, else empty.
    suffix: string;
    // Unit words, price basis, period and change, joined by " · ".
    caption: string;
};

type UnitReading = {
    // Words for the unit, a composed unit's numerator alone, or null for a
    // percentage (its sign is the suffix) and for no unit.
    words: string | null;
    // A composed unit's denominator; null for every other unit.
    per: UnitReading | null;
    percent: boolean;
    // A relative change: stored as a fraction, read as a per cent by scaling
    // by 100. It also sets `percent`, so a difference reads in points.
    relative: boolean;
    // The magnitude in words ("millions"), null for none and for "units".
    magnitude: string | null;
    basis: string | null;
    scale: number;
};

const MAGNITUDES: Record<string, number> = {
    thousands: 1e3,
    millions: 1e6,
    billions: 1e9,
    trillions: 1e12,
};
const PERCENT = /^(%|percent|percentage)$/i;
// The platform's growth unit, the ref or its label.
const RELATIVE_CHANGE = /^relative[ _-]?change$/i;
const ISO_CURRENCY = /^[A-Z]{3}$/;
// The platform's currency unit ref: "Currency" and an ISO 4217 code.
const CURRENCY_REF = /^Currency([A-Z]{3})$/;

// A length of time the graph names in the singular ("Year"). A number other
// than 1 counts it in the plural, as the API words it.
const TIME_NOUN = /^(year|month|day|hour)$/i;

const CURRENCY_NAMES = new Intl.DisplayNames(['en'], { type: 'currency' });

// A unit's name for what is counted in it: the plural of a length of time
// ("Years"), unless the one value beside it is 1 ("1 Year").
const countedName = (unit: string, one: boolean): string =>
    TIME_NOUN.test(unit) && !one ? `${unit}s` : unitName(unit);

// A unit's name: an ISO code or currency ref by Intl ("USD" and
// "CurrencyUSD" → "US Dollar"), a graph label as it stands, a raw ref spaced
// ("USDollar" → "US Dollar").
const unitName = (unit: string): string => {
    const iso = unit.match(CURRENCY_REF)?.[1] ?? (ISO_CURRENCY.test(unit) ? unit : null);

    return iso ? (CURRENCY_NAMES.of(iso) ?? iso) : spaceCamel(unit);
};

// The price basis, then whose prices deflated the amount as its own phrase,
// as the platform words it: "constant 2024 prices, donor prices".
const priceBasis = ({ prices, base_year, deflation_basis }: StructuredUnit): string | null => {
    if (!prices) {
        return null;
    }

    const basis =
        prices === 'constant' && base_year != null
            ? `constant ${base_year} prices`
            : `${prices} prices`;

    return deflation_basis ? `${basis}, ${deflation_basis} prices` : basis;
};

/** Whether a unit is a percentage: "Percent", "Percentage" or "%". */
const isPercentUnit = (unit: string | null | undefined): boolean =>
    unit != null && PERCENT.test(unit);

/** Whether a unit is a relative change, stored as a fraction (0.3158 is
 *  +31.6%): "RelativeChange" or its label. */
const isRelativeChangeUnit = (unit: string | null | undefined): boolean =>
    unit != null && RELATIVE_CHANGE.test(unit);

const NO_UNIT: UnitReading = {
    words: null,
    per: null,
    percent: false,
    relative: false,
    magnitude: null,
    basis: null,
    scale: 1,
};

const readStructured = (unit: StructuredUnit): UnitReading => {
    const scale = (unit.magnitude && MAGNITUDES[unit.magnitude]) || 1;

    return {
        ...NO_UNIT,
        words: unit.currency ? unitName(unit.currency) : null,
        magnitude: scale === 1 ? null : unit.magnitude,
        basis: priceBasis(unit),
        scale,
    };
};

// One side of a composed unit. A percentage is named here, since a rate
// per something takes no per cent sign. A denominator is one of its unit
// ("US Dollar per Year").
const readPart = (part: UnitPart, one: boolean): UnitReading => {
    if (typeof part === 'string') {
        return { ...NO_UNIT, words: countedName(part, one) };
    }

    return 'stat_var' in part ? { ...NO_UNIT, words: part.label } : readStructured(part);
};

// A side of a composed unit: its words with what qualifies them ("Euro
// (millions, constant 2020 prices)"), or the qualifiers alone where it names
// no currency ("thousands"). Null when it states neither.
const side = (words: string | null, qualifiers: (string | null)[]): string | null => {
    const stated = qualifiers.filter(Boolean);

    if (!words) {
        return stated.join(', ') || null;
    }

    return stated.length ? `${words} (${stated.join(', ')})` : words;
};

// Whether a side of a composed unit names or qualifies anything.
const qualified = ({ words, magnitude, basis }: UnitReading): boolean =>
    Boolean(words ?? magnitude ?? basis);

// Whether a number reads as 1, as the face prints it.
const readsAsOne = (value: number | undefined): boolean =>
    value !== undefined && compact(Math.abs(value)) === '1';

// The unit read for one number (`value`), or for several when there is none.
const readUnit = (unit: PayloadUnit | null | undefined, value?: number): UnitReading => {
    const one = readsAsOne(value);

    if (unit == null) {
        return NO_UNIT;
    }

    if (typeof unit === 'string') {
        if (isRelativeChangeUnit(unit)) {
            return { ...NO_UNIT, percent: true, relative: true, scale: 100 };
        }

        const percent = isPercentUnit(unit);

        return { ...NO_UNIT, words: percent ? null : countedName(unit, one), percent };
    }

    if (!('numerator' in unit)) {
        return readStructured(unit);
    }

    const numerator = readPart(unit.numerator, one);
    const per = readPart(unit.denominator, true);

    // A side that states nothing leaves no unit to read, and no scale.
    return qualified(numerator) && qualified(per) ? { ...numerator, per } : NO_UNIT;
};

// The unit's name and its qualifiers as the pieces a caption or a
// description joins. A composed unit is one piece: each side's qualifiers
// bracketed beside its name, or standing alone where the side names no
// currency. With `brackets` off a named side keeps its name alone, which is
// the unit in words.
const unitPieces = (
    name: string | null,
    reading: UnitReading,
    qualifiers: (string | null)[],
    brackets = true,
): (string | null)[] => {
    const named = (words: string | null, own: (string | null)[]) =>
        side(words, words && !brackets ? [] : own);

    if (!reading.per) {
        return [name, ...(brackets ? qualifiers : [])];
    }

    const numerator = named(name, qualifiers);
    const denominator = named(reading.per.words, [reading.per.magnitude, reading.per.basis]);

    return [numerator ? `${numerator} per ${denominator}` : `per ${denominator}`];
};

const oneDecimal = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 1,
    signDisplay: 'negative',
});
const twoDecimals = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 2,
    signDisplay: 'negative',
});

// Each letter, and the size from which a number takes it: where the tier
// below would round up to 1,000 of its own unit (999.995 to "1,000" at two
// decimals, 999,950 to "1000.0K" at one), so 999,950 reads "1.0M".
const LETTERS = [
    [1e12, 'T', 1e12 - 5e7],
    [1e9, 'B', 1e9 - 5e4],
    [1e6, 'M', 1e6 - 50],
    [1e3, 'K', 1e3 - 0.005],
] as const;

// What arithmetic leaves of zero (0.3 - 0.1 - 0.2 is -2.8e-17) is under this.
const NOISE = 1e-12;

const isZero = (value: number): boolean => Math.abs(value) < NOISE;

// A number at up to `places` decimals. One too small for them keeps two
// significant digits ("0.0042", "4.2e-7"), so only zero reads 0.
const decimals = (value: number, places: 1 | 2 = 2): string =>
    !isZero(value) && Math.abs(value) < 10 ** -places
        ? String(Number(value.toPrecision(2)))
        : (places === 1 ? oneDecimal : twoDecimals).format(value);

// A number compacted to one decimal with K, M, B or T ("23.4M"); below a
// thousand, up to two decimals ("441.9"). `gap` sits before the letter.
const compact = (value: number, gap = ''): string => {
    const abs = Math.abs(value);

    for (const [size, letter, from] of LETTERS) {
        if (abs >= from) {
            return `${(value / size).toFixed(1)}${gap}${letter}`;
        }
    }

    return decimals(value);
};

const everyDigit = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 20,
    signDisplay: 'negative',
});

// A number with every stored digit, and the exponent JavaScript writes where
// twenty decimals would read 0 (1e-21).
const exact = (value: number): string => {
    const text = everyDigit.format(value);

    return value !== 0 && /^-?0$/.test(text) ? String(value) : text;
};

// A stored relative change as a per cent. The point moves in the number's text, since
// 0.07 * 100 is 7.000000000000001.
const asPercent = (fraction: number): number => {
    if (isZero(fraction)) {
        return 0;
    }

    const [digits, exponent = '0'] = String(fraction).split('e');

    return Number(`${digits}e${Number(exponent) + 2}`);
};

/** How a figure is written: `short` for a face, an axis or a sentence
 *  ("37.0K"), `cell` for a Studio table ("37.0 K"), `grouped` in full at up to
 *  two decimals ("37,012.25"), and `exact` with every stored digit. */
export type FigureForm = 'short' | 'cell' | 'grouped' | 'exact';

/** The text of a figure in its unit, null for a figure with none: a
 *  percentage with its sign, in full ("1,250%"), a relative change as a per
 *  cent (11.84 is "1,184%"), any other value in `form`. The magnitude of a
 *  structured unit is left to the unit's words. */
export const figureText = (
    value: number,
    unit: PayloadUnit | null | undefined,
    form: FigureForm = 'short',
): string => {
    const { percent, relative } = readUnit(unit);
    const shown = relative ? asPercent(value) : value;
    const text =
        form === 'exact'
            ? exact(shown)
            : percent || form === 'grouped'
              ? decimals(shown)
              : compact(shown, form === 'cell' ? ' ' : '');

    return percent ? `${text}%` : text;
};

// The fewest decimals that write `step` whole, past float noise.
const decimalsOf = (step: number): number => {
    const whole = (places: number) => {
        const units = step * 10 ** places;

        return Math.abs(units - Math.round(units)) <= 1e-6 * units;
    };
    let places = 0;

    while (places < 12 && !whole(places)) {
        places += 1;
    }

    return places;
};

/** A figure on an axis whose ticks stand `step` apart, as `figureText` writes
 *  it but with the decimals that tell each tick from the next ("1.22M"). */
export const tickText = (
    value: number,
    unit: PayloadUnit | null | undefined,
    step: number,
): string => {
    const { percent, relative } = readUnit(unit);
    const [shown, gap] = relative ? [asPercent(value), asPercent(step)] : [value, step];
    const [size, letter] = (!percent && LETTERS.find(([, , from]) => Math.abs(shown) >= from)) || [
        1,
        '',
    ];
    const places = decimalsOf(Math.abs(gap) / size);

    if (letter) {
        return `${(shown / size).toFixed(Math.max(1, places))}${letter}`;
    }

    const text = shown.toLocaleString('en-US', {
        maximumFractionDigits: places,
        signDisplay: 'negative',
    });

    return percent ? `${text}%` : text;
};

/** A table cell that holds a figure: its text, and the number that text
 *  shows, which it sorts by. */
export type Figure = { text: string; value: number };

/** A figure as a table cell. */
export const figureCell = (
    value: number,
    unit: PayloadUnit | null | undefined,
    form: FigureForm = 'cell',
): Figure => ({
    text: figureText(value, unit, form),
    value: readUnit(unit).relative ? asPercent(value) : value,
});

// A face number with the typographic minus the change line uses.
const typographicMinus = (text: string): string => text.replace(/^-/, '−');

// A typographic minus for a fall, a plus for a rise.
const signed = (value: number, text: string): string =>
    `${value > 0 ? '+' : value < 0 ? '−' : ''}${text}`;

// "+1.9% from 2023", or "+1.9% from 2020 to 2021" when the comparison ends
// on a year other than the headline's. A difference reads in the card's own
// unit, and a difference between percentages in points at two decimals. A
// change that rounds to zero at the decimals of the headline (`scaled`) reads
// "unchanged from 2023".
const changeText = (
    { derivation, basis, value }: PayloadChange,
    unit: UnitReading,
    period: string | undefined,
    scaled: number,
): string => {
    const [start, end] = basis.map(formatPeriod);
    const from =
        period && end === formatPeriod(period) ? `from ${start}` : `from ${start} to ${end}`;
    const relative = derivation === 'percent_change';
    const size = Math.abs(value) * (relative ? 1 : unit.scale);
    const step = relative
        ? 0.1
        : !isZero(scaled) && Math.abs(scaled) < 0.01
          ? Math.abs(scaled) / 100
          : 0.01;

    if (size < step / 2) {
        return `unchanged ${from}`;
    }

    const amount = relative
        ? oneDecimal.format(size)
        : unit.percent
          ? decimals(size)
          : compact(size);
    const suffix = relative ? '%' : unit.percent ? ' pts' : '';

    return `${signed(value, `${amount}${suffix}`)} ${from}`;
};

/** The unit as the More Info panel names it: its words, its magnitude and
 *  its price basis ("US Dollar, millions, constant 2023 prices"), since the
 *  card's chart, table and file hold the values unscaled. A composed unit
 *  brackets them beside its numerator ("Euro (constant 2020 prices) per
 *  Total population"). A percentage reads "Percent", and no unit gives
 *  null. */
export const unitDescription = (unit: PayloadUnit | null | undefined): string | null => {
    const reading = readUnit(unit);
    const name = reading.relative ? 'Relative change' : reading.percent ? 'Percent' : reading.words;
    const parts = unitPieces(name, reading, [reading.magnitude, reading.basis]).filter(Boolean);

    return parts.length ? parts.join(', ') : null;
};

/** The unit in words for a caption or a chip: "US Dollar", "Person", "US
 *  Dollar per Total population". A length of time is plural ("Years") unless
 *  `value`, the one number the words stand beside, is 1. A percentage and no
 *  unit give null. */
export const unitWords = (unit: PayloadUnit | null | undefined, value?: number): string | null => {
    const reading = readUnit(unit, value);

    return unitPieces(reading.words, reading, [reading.basis], false)[0] ?? null;
};

/** The number with its suffix as one string: "23.4M", "12.3%". */
export const faceText = ({ amount, suffix }: StatFace): string => `${amount}${suffix}`;

export const statFace = ({ value, period, unit, change }: StatValue): StatFace => {
    const reading = readUnit(unit, value);
    const scaled = reading.relative ? asPercent(value) : value * reading.scale;

    return {
        amount: reading.relative
            ? signed(scaled, decimals(Math.abs(scaled), 1))
            : typographicMinus(reading.percent ? decimals(scaled) : compact(scaled)),
        suffix: reading.percent ? '%' : '',
        caption: [
            ...unitPieces(reading.words, reading, [reading.basis]),
            period && formatPeriod(period),
            change && changeText(change, reading, period, scaled),
        ]
            .filter(Boolean)
            .join(' · '),
    };
};

/** A stat card's face: drawn from its raw headline, or, for a card saved
 *  before it kept one, from the display text it holds. */
export const keyNumberFace = (widget: KeyNumberWidget): StatFace => {
    if (widget.stat) {
        return statFace(widget.stat);
    }

    const reading = readUnit(widget.unit, Number(widget.value));

    return {
        amount: widget.value,
        suffix: reading.percent && !reading.relative ? '%' : '',
        caption: [reading.words, widget.period, widget.change].filter(Boolean).join(' · '),
    };
};

/** A stored unit label as the site shows it: in words (`unitWords`), or, for
 *  a percentage, which `unitWords` leaves to the number's sign, "Relative
 *  change" or the label as it stands. `value` is the one number the label
 *  stands beside. */
export const shownUnit = (unit: string | null | undefined, value?: number): string | null =>
    isRelativeChangeUnit(unit) ? 'Relative change' : (unitWords(unit, value) ?? (unit || null));
