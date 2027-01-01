/**
 * A stat card's face: the number, a per cent sign when the unit is a percentage, and one caption,
 * such as "US Dollar · constant 2023 prices · 2024 · +1.9% from 2023".
 *
 * A unit is a graph label ("US Dollar"), a raw ref ("USDollar", or "CurrencyUSD" from a card saved
 * before the platform labelled units), a structured currency amount, or a composed unit ("US Dollar
 * per Total population").
 *
 * A composed unit's magnitude and price basis are in brackets beside the part they belong to. A
 * price basis names whose prices deflated the amount where the unit says, so a donor's and a
 * recipient's amounts in one currency and base year read apart.
 *
 * The value is scaled by the unit's magnitude before it is compacted once, so the face never says
 * "M" and "millions" together. A composed unit scales by its numerator's magnitude.
 */

import type { KeyNumberWidget } from '../chat/widgets.ts';
import { spaceCamel } from '../spaceCamel.ts';
import type { PayloadChange, PayloadUnit, StructuredUnit, UnitPart } from './payload.ts';
import { formatPeriod } from './period.ts';

export type StatValue = {
    value: number;
    period?: string;
    unit?: PayloadUnit;
    change?: PayloadChange;
};

export type StatFace = {
    amount: string;
    suffix: string;
    caption: string;
};

type UnitReading = {
    words: string | null;
    per: UnitReading | null;
    percent: boolean;
    relative: boolean;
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
const RELATIVE_CHANGE = /^relative[ _-]?change$/i;
const ISO_CURRENCY = /^[A-Z]{3}$/;
const CURRENCY_REF = /^Currency([A-Z]{3})$/;

const TIME_NOUN = /^(year|month|day|hour)$/i;

const CURRENCY_NAMES = new Intl.DisplayNames(['en'], { type: 'currency' });

const countedName = (unit: string, one: boolean): string =>
    TIME_NOUN.test(unit) && !one ? `${unit}s` : unitName(unit);

// "USD" and "CurrencyUSD" → "US Dollar", "USDollar" → "US Dollar". A graph label stays as it is.
const unitName = (unit: string): string => {
    const iso = unit.match(CURRENCY_REF)?.[1] ?? (ISO_CURRENCY.test(unit) ? unit : null);

    return iso ? (CURRENCY_NAMES.of(iso) ?? iso) : spaceCamel(unit);
};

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

const isPercentUnit = (unit: string | null | undefined): boolean =>
    unit != null && PERCENT.test(unit);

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

const readPart = (part: UnitPart, one: boolean): UnitReading => {
    if (typeof part === 'string') {
        return { ...NO_UNIT, words: countedName(part, one) };
    }

    return 'stat_var' in part ? { ...NO_UNIT, words: part.label } : readStructured(part);
};

const side = (words: string | null, qualifiers: (string | null)[]): string | null => {
    const stated = qualifiers.filter(Boolean);

    if (!words) {
        return stated.join(', ') || null;
    }

    return stated.length ? `${words} (${stated.join(', ')})` : words;
};

const qualified = ({ words, magnitude, basis }: UnitReading): boolean =>
    Boolean(words ?? magnitude ?? basis);

const readsAsOne = (value: number | undefined): boolean =>
    value !== undefined && compact(Math.abs(value)) === '1';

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

    return qualified(numerator) && qualified(per) ? { ...numerator, per } : NO_UNIT;
};

// A composed unit is one piece: each side's qualifiers bracketed beside its name. With `brackets`
// off a named side keeps its name alone, which is the unit in words.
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

// Each letter, and the size from which a number takes it: where the tier below would round up to
// 1,000 of its unit, so 999,950 reads "1.0M".
const LETTERS = [
    [1e12, 'T', 1e12 - 5e7],
    [1e9, 'B', 1e9 - 5e4],
    [1e6, 'M', 1e6 - 50],
    [1e3, 'K', 1e3 - 0.005],
] as const;

// What arithmetic leaves of zero (0.3 - 0.1 - 0.2 is -2.8e-17) is under this.
const NOISE = 1e-12;

const isZero = (value: number): boolean => Math.abs(value) < NOISE;

// A number too small for `places` decimals keeps two significant digits ("0.0042", "4.2e-7"), so
// only zero reads 0.
const decimals = (value: number, places: 1 | 2 = 2): string =>
    !isZero(value) && Math.abs(value) < 10 ** -places
        ? String(Number(value.toPrecision(2)))
        : (places === 1 ? oneDecimal : twoDecimals).format(value);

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

const exact = (value: number): string => {
    const text = everyDigit.format(value);

    return value !== 0 && /^-?0$/.test(text) ? String(value) : text;
};

// The point moves in the number's text, since 0.07 * 100 is 7.000000000000001.
const asPercent = (fraction: number): number => {
    if (isZero(fraction)) {
        return 0;
    }

    const [digits, exponent = '0'] = String(fraction).split('e');

    return Number(`${digits}e${Number(exponent) + 2}`);
};

/** `short` for a face, an axis or a sentence ("37.0K"), `cell` for a Studio table ("37.0 K"),
 *  `grouped` in full at up to two decimals ("37,012.25"), and `exact` with every stored digit. */
export type FigureForm = 'short' | 'cell' | 'grouped' | 'exact';

/** A percentage is in full with its sign ("1,250%"), and a relative change is a per cent (11.84 is
 *  "1,184%"). The magnitude of a structured unit is left to the unit's words. */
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

/** A figure on an axis whose ticks stand `step` apart, with the decimals that tell each tick from
 *  the next ("1.22M"). */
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

export type Figure = { text: string; value: number };

export const figureCell = (
    value: number,
    unit: PayloadUnit | null | undefined,
    form: FigureForm = 'cell',
): Figure => ({
    text: figureText(value, unit, form),
    value: readUnit(unit).relative ? asPercent(value) : value,
});

const typographicMinus = (text: string): string => text.replace(/^-/, '−');

const signed = (value: number, text: string): string =>
    `${value > 0 ? '+' : value < 0 ? '−' : ''}${text}`;

// "+1.9% from 2023", or "+1.9% from 2020 to 2021" when the comparison ends on a year other than the
// headline's. A difference between percentages reads in points. A change that rounds to zero at the
// decimals of the headline (`scaled`) reads "unchanged from 2023".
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

export const unitDescription = (unit: PayloadUnit | null | undefined): string | null => {
    const reading = readUnit(unit);
    const name = reading.relative ? 'Relative change' : reading.percent ? 'Percent' : reading.words;
    const parts = unitPieces(name, reading, [reading.magnitude, reading.basis]).filter(Boolean);

    return parts.length ? parts.join(', ') : null;
};

export const unitWords = (unit: PayloadUnit | null | undefined, value?: number): string | null => {
    const reading = readUnit(unit, value);

    return unitPieces(reading.words, reading, [reading.basis], false)[0] ?? null;
};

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

export const shownUnit = (unit: string | null | undefined, value?: number): string | null =>
    isRelativeChangeUnit(unit) ? 'Relative change' : (unitWords(unit, value) ?? (unit || null));
