import assert from 'node:assert/strict';
import test from 'node:test';

import { Client } from '@developmentfinance/client';
import { RateLimitError } from '@developmentfinance/client/errors';
import type { Row } from '@developmentfinance/client/types';

import { createLane, createPacer } from '#lib/pacing.ts';

import refs from '../_data/refs.json' with { type: 'json' };
import type { Donor, LiveData, Offer } from '../_data/types.ts';

import { findDonor } from './counts.ts';
import {
    basisKey,
    basisOf,
    ConversionRefusalError,
    type Converter,
    currencyMatches,
    DAC_CURRENCIES,
    fetchUnit,
    isBuilt,
    liveDonor,
    maskTo,
    offerFromOptions,
    pickCurrency,
    priceBases,
    type RefusalCode,
    resumePick,
    seriesFromRefs,
    seriesFromRows,
    type Unit,
    unitEdit,
    unitPhrase,
    validBaseYear,
    wasLimited,
} from './live.ts';
import { COUNTS, OFFER } from './testFixture.ts';

const counts = COUNTS;
const offer = OFFER;
const live: LiveData = { series: seriesFromRefs(refs.data), offer };

const france = (): Donor => {
    const donor = findDonor(counts, 'country/FRA');
    assert.ok(donor);
    return donor;
};

const EUR_2023: Unit = { currency: 'EUR', prices: 'constant', baseYear: 2023 };

const CURRENT: Unit = { ...EUR_2023, prices: 'current' };

test('unitEdit sets the unit on a series, over the years DFO converts where a rate is missing', () => {
    const [gross] = live.series;

    assert.ok(gross);
    assert.deepEqual(unitEdit(gross, EUR_2023, offer), {
        base: gross.dataset,
        set: { unit: { currency: 'EUR', prices: 'constant', base_year: 2023 } },
    });
    assert.deepEqual(unitEdit(gross, CURRENT, offer).set, {
        unit: { currency: 'EUR', prices: 'current' },
    });

    const cut: Offer = {
        currencies: offer.currencies.map((currency) => ({
            ...currency,
            windows: { current: { gross: { from: 2016, to: 2024 } }, constant: {} },
        })),
    };

    assert.deepEqual(unitEdit(gross, CURRENT, cut).set, {
        unit: { currency: 'EUR', prices: 'current' },
        window: { kind: 'range', from: 2016, to: 2024 },
    });
    assert.equal('window' in unitEdit(gross, EUR_2023, cut).set, false);
});

const EUR_CELL = '{"base_year":2023,"currency":"EUR","prices":"constant"}';

/** One of France's rows in constant 2023 euros, as a version serves it. */
const row = (year: number, value: number | null, over: Partial<Row> = {}): Row => ({
    financingProvider: 'country/FRA',
    time_period: String(year),
    value,
    unit: EUR_CELL,
    unit_label: 'Constant 2023 euros',
    ...over,
});

const ROWS = [
    row(2016, 9_506_000_000),
    row(2017, 10_097_000_000),
    row(2018, 11_733_000_000),
    row(1999, 1),
    row(2016, 5_000_000, { financingProvider: 'country/FIN' }),
];

const YEARS = [2015, 2016, 2017, 2018];

test("seriesFromRows reads every donor's figures by year in millions", () => {
    assert.deepEqual(
        [...seriesFromRows(ROWS, 'gross', YEARS, EUR_2023)],
        [
            ['country/FRA', [null, 9506, 10097, 11733]],
            ['country/FIN', [null, 5, null, null]],
        ],
    );
});

/** A check that a call threw a ConversionRefusalError with `code`. */
const refused = (code: RefusalCode) => (error: unknown) =>
    error instanceof ConversionRefusalError && error.code === code;

test('seriesFromRows refuses another unit, no figure, and two figures for one year', () => {
    for (const [rows, code] of [
        [[row(2016, 1, { unit: 'USD', unit_label: 'Current US dollars' })], 'unit'],
        [[row(2016, 1, { unit: EUR_CELL.replace('2023', '2022') })], 'unit'],
        [[row(2016, 1, { unit: '{"currency":"EUR","prices":"current"}' })], 'unit'],
        [[], 'empty'],
        [[row(2016, null)], 'empty'],
        [[row(2016, 1), row(2016, 1)], 'two_values'],
    ] as const) {
        assert.throws(() => seriesFromRows(rows, 'gross', YEARS, EUR_2023), refused(code), code);
    }
});

type Edit = ReturnType<typeof unitEdit>;

/**
 * The page's client on a stand-in network that answers each edit with a dataset, or `refusal`,
 * through a pacer whose `fetch` the client uses.
 */
const editsOver = (refusal: () => Response) => {
    const sent: { url: string; body: Edit }[] = [];
    const pacer = createPacer({
        limit: 4,
        fetch: async (input, init) => {
            const request = new Request(input, init);

            sent.push({ url: request.url, body: (await request.json()) as Edit });

            return refusal();
        },
    });
    const client = new Client({
        apiKey: false,
        dataApi: 'v2',
        fetch: pacer.fetch,
        maxRetries: 0,
    });

    return { client, pacer, sent };
};

const FRANCE_EUR = {
    live,
    timeoutMs: 30_000,
    unit: EUR_2023,
    years: YEARS,
    signal: new AbortController().signal,
};

test("fetchUnit rejects a 429 as the client's RateLimitError, with the allowance it reports", async () => {
    const { client, pacer, sent } = editsOver(() =>
        Response.json(
            {
                type: 'about:blank',
                title: 'Too many requests',
                status: 429,
                code: 'rate_limited',
                detail: 'Too many requests.',
                retryable: true,
            },
            {
                status: 429,
                headers: {
                    'content-type': 'application/problem+json',
                    'retry-after': '12',
                    'x-ratelimit-remaining': '0',
                    'x-ratelimit-reset': '12',
                },
            },
        ),
    );

    await assert.rejects(
        fetchUnit({ ...FRANCE_EUR, client, lane: createLane(1) }),
        (error) => error instanceof RateLimitError && wasLimited(error, pacer),
    );
    assert.equal(pacer.allowance('write')?.remaining, 0);
    // The first refusal stops the pick, so the other eight series are never sent.
    assert.deepEqual(sent, [
        {
            url: 'https://developmentfinance.org/v2/datasets',
            body: unitEdit(live.series[0]!, EUR_2023, offer),
        },
    ]);
});

test('a failed pick is put down to the limits only on a refusal or a wait for the next minute', async () => {
    const { client, pacer, sent } = editsOver(() =>
        Response.json({}, { headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '30' } }),
    );

    // An answer that says the allowance is spent, so the pacer holds the pick past its time.
    await pacer.fetch('https://developmentfinance.org/v2/datasets', { method: 'POST', body: '{}' });

    const heldPick = await fetchUnit({
        ...FRANCE_EUR,
        timeoutMs: 5,
        client,
        lane: createLane(1),
    }).then(
        () => assert.fail('the pick succeeds'),
        (error: unknown) => error,
    );

    assert.equal(sent.length, 1);
    assert.equal(wasLimited(heldPick, pacer), true);

    // The same allowance, spent, beside failures it did not cause.
    for (const error of [
        new ConversionRefusalError('two_values', 'two values'),
        new TypeError('fetch failed'),
        new DOMException('superseded', 'AbortError'),
    ]) {
        assert.equal(wasLimited(error, pacer), false, error.name);
    }

    // A slow build with allowance left.
    assert.equal(wasLimited(heldPick, { allowance: () => null }), false);
});

/** A converter that names a dataset for each edit after `ms` and serves ROWS for it, or fails
 *  the `failAt`th edit it is sent. */
const timedConverter = ({ ms = 1, failAt }: { ms?: number; failAt?: number } = {}) => {
    const signals: AbortSignal[] = [];
    const edits: Edit[] = [];
    const fetched: string[] = [];
    let running = 0;
    let most = 0;
    const client = {
        request: async (
            _method: string,
            _path: string,
            { json, signal }: { json: Edit; signal: AbortSignal },
        ) => {
            signals.push(signal);
            edits.push(json);
            running += 1;
            most = Math.max(most, running);
            const index = signals.length;

            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(resolve, ms);

                signal.addEventListener('abort', () => {
                    clearTimeout(timer);
                    reject(signal.reason);
                });
            }).finally(() => {
                running -= 1;
            });

            if (index === failAt) {
                throw new Error('connection reset');
            }

            return { status: 201, json: () => ({ id: `${json.base} in euros` }) };
        },
        fetch: async (id: string) => {
            fetched.push(id);

            return { toRows: async () => ROWS };
        },
    } as unknown as Converter; // the part of a response and a dataset fetchUnit reads

    return { client, signals, edits, fetched, most: () => most };
};

const KEYS = live.series.map(({ key }) => key);

test("fetchUnit reads every donor's figures from the dataset each edit names, within the lane", async () => {
    const { client, edits, fetched, most } = timedConverter();
    const figures = await fetchUnit({ ...FRANCE_EUR, client, lane: createLane(3) });

    assert.equal(most(), 3);
    assert.deepEqual(
        edits,
        live.series.map((one) => unitEdit(one, EUR_2023, offer)),
    );
    assert.deepEqual(
        fetched.toSorted(),
        live.series.map(({ dataset }) => `${dataset} in euros`).toSorted(),
    );
    assert.deepEqual(Object.keys(figures), KEYS);

    const finland = basisOf(figures, 'country/FIN', YEARS);

    assert.ok(KEYS.every((key) => finland[key].join() === ',5,,'));
    // A donor DFO serves no row for is blank.
    assert.deepEqual(basisOf(figures, 'country/ESP', YEARS).gross, [null, null, null, null]);
});

test('fetchUnit refuses an answer that names no dataset', async () => {
    const client = {
        request: async () => ({ status: 302, json: () => ({}) }),
    } as unknown as Converter; // the part of a response fetchUnit reads

    await assert.rejects(
        fetchUnit({ ...FRANCE_EUR, client, lane: createLane(4) }),
        refused('dataset'),
    );
});

test('fetchUnit sends none of its queued series after one fails, and aborts those in flight', async () => {
    const { client, signals } = timedConverter({ ms: 5, failAt: 1 });

    await assert.rejects(
        fetchUnit({ ...FRANCE_EUR, client, lane: createLane(2) }),
        /connection reset/,
    );
    // Nine series, two at a time. The first fails, the second is aborted, and the queued
    // seven are not sent.
    assert.equal(signals.length, 2);
    assert.ok(signals.every((signal) => signal.aborted));
});

test("fetchUnit times each series from when it leaves the lane's queue", async () => {
    const lane = createLane(1);
    let release = () => {};
    const held = lane.run(
        () =>
            new Promise<void>((resolve) => {
                release = resolve;
            }),
    );
    const { client } = timedConverter({ ms: 1 });
    const fetched = fetchUnit({ ...FRANCE_EUR, client, lane, timeoutMs: 20 });

    // Queued for longer than the timeout, each series still has its whole 20 ms.
    await new Promise((resolve) => setTimeout(resolve, 40));
    release();
    await held;

    assert.deepEqual(Object.keys(await fetched), KEYS);

    // A series that outlasts its own timeout fails the pick.
    const slow = timedConverter({ ms: 50 });

    await assert.rejects(
        fetchUnit({ ...FRANCE_EUR, client: slow.client, lane, timeoutMs: 10 }),
        (error) => error instanceof DOMException && error.name === 'TimeoutError',
    );
});

test('fetchUnit takes an aborted pick out of the queue at once', async () => {
    const lane = createLane(1);
    let release = () => {};
    const held = lane.run(
        () =>
            new Promise<void>((resolve) => {
                release = resolve;
            }),
    );
    const { client, signals } = timedConverter();
    const controller = new AbortController();
    const fetched = fetchUnit({ ...FRANCE_EUR, client, lane, signal: controller.signal });
    const reason = new Error('superseded');

    controller.abort(reason);
    await assert.rejects(fetched, (error) => error === reason);

    release();
    await held;
    assert.equal(signals.length, 0);
});

test('maskTo and liveDonor keep every null the built figures hold, at each price basis', () => {
    assert.deepEqual(maskTo([1, null, 3], [10, 20, null]), [10, null, null]);

    const committed = france();
    const index = counts.years.indexOf(2025);
    const ones = counts.years.map(() => 1);
    const basis = Object.fromEntries(
        Object.keys(committed.series).map((key) => [key, ones]),
    ) as Parameters<typeof liveDonor>[1]['current'];
    const donor = liveDonor(committed, { constant: basis });

    // France publishes no 2025 commitments, so the live 1 stays blank.
    assert.equal(committed.series.commitments.constant[index], null);
    assert.equal(donor.series.commitments.constant[index], null);
    assert.equal(donor.series.gross.constant[index], 1);
    assert.ok(
        donor.series.gross.current.every((value) => value === null),
        'unfetched basis',
    );
    assert.deepEqual(donor.odaGni, committed.odaGni);
});

test('isBuilt and basisKey tell built units from live ones', () => {
    const usd = (prices: 'current' | 'constant', baseYear: number): Unit => ({
        currency: 'USD',
        prices,
        baseYear,
    });

    assert.equal(isBuilt(usd('current', 2010), counts), true);
    assert.equal(isBuilt(usd('constant', counts.baseYear), counts), true);
    assert.equal(isBuilt(usd('constant', 2010), counts), false);
    assert.equal(isBuilt(EUR_2023, counts), false);
    assert.equal(basisKey(EUR_2023), 'EUR constant 2023');
    assert.equal(basisKey(CURRENT), 'EUR current');
});

test('the picker offers each currency at the bases and base years DFO converts it at', () => {
    assert.deepEqual(priceBases(offer, 'EUR'), {
        current: true,
        baseYears: { min: 1973, max: 2025 },
    });
    assert.deepEqual(priceBases(offer, 'XYZ'), { current: false, baseYears: null });

    const euro = priceBases(offer, 'EUR');

    assert.equal(validBaseYear(' 2023 ', euro), 2023);
    assert.equal(validBaseYear('1972', euro), null);
    assert.equal(validBaseYear('20', euro), null);

    // A pick keeps the basis and moves the base year inside the currency's run.
    assert.deepEqual(pickCurrency({ ...EUR_2023, baseYear: 1965 }, 'HUF', offer), {
        currency: 'HUF',
        prices: 'constant',
        baseYear: 2003,
    });
    assert.deepEqual(pickCurrency({ ...EUR_2023, prices: 'current' }, 'GBP', offer), {
        currency: 'GBP',
        prices: 'current',
        baseYear: 2023,
    });

    // A currency that converts only at constant prices moves a current-price pick there.
    const krona = offer.currencies.find(({ code }) => code === 'SEK');

    assert.ok(krona);

    const constantOnly = {
        ...offer,
        currencies: [...offer.currencies, { ...krona, code: 'XCO', current: false }],
    };

    assert.equal(priceBases(constantOnly, 'XCO').current, false);
    assert.equal(
        pickCurrency({ ...EUR_2023, prices: 'current' }, 'XCO', constantOnly)?.prices,
        'constant',
    );
    assert.equal(pickCurrency(EUR_2023, 'XYZ', offer), null);
});

test('currencyMatches finds a currency by name or code, by name', () => {
    assert.deepEqual(currencyMatches(offer, 'eur')[0], { code: 'EUR', name: 'Euros' });
    assert.ok(currencyMatches(offer, 'kronur').some(({ code }) => code === 'ISK'));
    assert.equal(currencyMatches(offer, '').length, offer.currencies.length);
    assert.deepEqual(currencyMatches(offer, 'zzzz'), []);

    const names = currencyMatches(offer, 'dollar').map(({ name }) => name);

    assert.deepEqual(
        names,
        names.toSorted((a, b) => a.localeCompare(b, 'en-GB')),
    );
    assert.equal(unitPhrase(EUR_2023, offer), 'constant 2023 euros');
    assert.equal(
        unitPhrase({ ...EUR_2023, currency: 'USD', prices: 'current' }, offer),
        'current US dollars',
    );
});

test('seriesFromRefs takes each monetary series from its current-price dataset', () => {
    assert.deepEqual(KEYS, [
        'gross',
        'net',
        'grantEquivalent',
        'commitments',
        'headline',
        'bilateral',
        'multilateral',
        'refugeeCosts',
        'grossNonGrants',
    ]);
    assert.equal(live.series[0]?.dataset, refs.data['gross/current'].dataset);
    assert.throws(() => seriesFromRefs({}));
});

/** A currency option as `GET /v2/datasets/{id}/options?axis=currency` lists it. */
const option = (
    code: string,
    {
        years = { from: 1973, to: 2025 },
        current = {},
    }: { years?: { from: number; to: number }; current?: Record<string, unknown> | null } = {},
) => ({
    kind: 'currency',
    id: code,
    label: `${code} noun`,
    ...(current && {
        current: { coverage: { from: 2015, to: 2024 }, active: false, ...current },
    }),
    constant: {
        coverage: { from: 2015, to: 2025 },
        base_years: [years],
        base_year: 2024,
        active: false,
    },
    edits: [],
});

test('offerFromOptions keeps the DAC currencies at the bases and years every series shares', () => {
    const others = DAC_CURRENCIES.filter((code) => code !== 'EUR').map((code) => option(code));
    const { currencies } = offerFromOptions([
        {
            key: 'gross',
            items: [
                ...others,
                option('EUR', { current: { years_without_rate: [{ from: 2025, to: 2025 }] } }),
                option('BRL'),
            ],
        },
        { key: 'net', items: [...others, option('EUR', { years: { from: 1990, to: 2020 } })] },
    ]);

    assert.equal(currencies.length, DAC_CURRENCIES.length);
    assert.deepEqual(
        currencies.find(({ code }) => code === 'EUR'),
        {
            code: 'EUR',
            noun: 'EUR noun',
            current: true,
            baseYears: { min: 1990, max: 2020 },
            windows: { current: { gross: { from: 2015, to: 2024 } }, constant: {} },
        },
    );

    // One series that lacks a basis takes it from the offer.
    const noCurrent = offerFromOptions([
        { key: 'gross', items: [...others, option('EUR')] },
        { key: 'net', items: [...others, option('EUR', { current: null })] },
    ]);

    assert.equal(priceBases(noCurrent, 'EUR').current, false);
});

test('offerFromOptions refuses a DAC currency missing, an item that is no currency, and no series', () => {
    const items = DAC_CURRENCIES.map((code) => option(code));

    assert.throws(() =>
        offerFromOptions([
            { key: 'gross', items },
            { key: 'net', items: items.slice(1) },
        ]),
    );
    assert.throws(() => offerFromOptions([{ key: 'gross', items: [...items, { id: 1 }] }]));
    assert.throws(() => offerFromOptions([]));
});

test('when the counts change, a pick they hold shows at once and any other is fetched again from the built currency', () => {
    const start = {
        donorId: 'DAC',
        unit: { currency: 'USD', prices: 'current', baseYear: 2024 },
    } as const;
    const euros = {
        donorId: 'FRA',
        unit: { currency: 'EUR', prices: 'constant', baseYear: 2024 },
    } as const;
    const dollars = {
        donorId: 'FRA',
        unit: { currency: 'USD', prices: 'constant', baseYear: 2024 },
    } as const;
    // Counts read again in a later year, whose constant dollars no longer hold 2024 prices.
    const later = { ...COUNTS, baseYear: 2025 };

    assert.deepEqual(resumePick(null, start, COUNTS), { picked: start, shown: start });
    assert.deepEqual(resumePick(dollars, start, COUNTS), { picked: dollars, shown: dollars });
    assert.deepEqual(resumePick(euros, start, COUNTS), {
        picked: euros,
        shown: { donorId: 'FRA', unit: { currency: 'USD', prices: 'constant', baseYear: 2024 } },
    });
    assert.deepEqual(resumePick(dollars, start, later), {
        picked: dollars,
        shown: { donorId: 'FRA', unit: { currency: 'USD', prices: 'constant', baseYear: 2025 } },
    });
});
