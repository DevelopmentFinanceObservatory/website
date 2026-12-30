import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import type { Group } from './thresholds.ts';
import {
    groupTransfers,
    lastActualYear,
    NO_DATA_ISO3,
    parseGroups,
    SET_ASIDE_ISO3,
    swing,
    transfersByCountry,
    TRANSFER_GROUPS,
    transfersFromRead,
    transfersHeading,
    TransfersCheckError,
    valuesByCountry,
    type TransferLine,
    type TransferMember,
    type TransfersData,
} from './transfers.ts';

const YEARS = [2019, 2020, 2021, 2022, 2023];

const data: TransfersData = {
    release: 'test',
    years: YEARS,
    countries: [
        { iso3: 'AAA', name: 'A', group: 'insolvent', values: [1, 2, null, 4, 5] },
        { iso3: 'BBB', name: 'B', group: 'insolvent', values: [10, null, null, 40, 50] },
        { iso3: 'CCC', name: 'C', group: 'lower-risk', values: [100, 100, 100, 100, 100] },
        { iso3: SET_ASIDE_ISO3, name: 'India', group: 'lower-risk', values: [9, 9, 9, 9, 9] },
        { iso3: 'ZZZ', name: 'Z', group: 'not-in-dsa', values: [7, 7, 7, 7, 7] },
    ],
};

const line = (values: (number | null)[]): TransferLine => ({ key: 'service', members: [], values });

test("groupTransfers regroups countries by the caller's grouping", () => {
    const grouping: Record<string, Group> = { AAA: 'service', BBB: 'service', CCC: 'debt' };
    grouping[SET_ASIDE_ISO3] = 'debt';
    const { lines, aside } = groupTransfers(data, (iso3) => grouping[iso3] ?? null);

    assert.deepEqual(
        lines.map(({ key, members }) => [key, members]),
        [
            ['debt', ['CCC']],
            ['service', ['AAA', 'BBB']],
            ['outside', ['ZZZ']],
        ],
    );
    // A year sums the members that report; a year none reports is null.
    assert.deepEqual(lines[1]?.values, [11, 2, null, 44, 55]);
    assert.equal(aside?.line, 'debt');
    assert.deepEqual(lines[0]?.values, [100, 100, 100, 100, 100]);
});

test('swing finds the inflow before the first outflow and the lowest outflow after it', () => {
    assert.deepEqual(swing(line([30, 50, 10, -4, -8]), YEARS), {
        inflow: { year: 2020, value: 50 },
        outflow: { year: 2023, value: -8 },
    });
    assert.equal(swing(line([5, 5, 5, 5, 5]), YEARS), null);
    assert.equal(swing(line([-1, 5, 5, 5, 5]), YEARS), null);
});

test('transfersHeading states the swing, or asks a question when there is none', () => {
    assert.equal(
        transfersHeading([line([3e9, 52.06e9, 10e9, -11.64e9, 1e9])], YEARS),
        'Countries above the debt-service threshold went from a net inflow of $52.1 billion in 2020 to a net outflow of $11.6 billion in 2022.',
    );
    assert.match(transfersHeading([line([1, 2, 3, 4, 5])], YEARS), /\?$/);
    assert.match(transfersHeading([], YEARS), /\?$/);
});

// The parity fixture: the Python step's output for seven countries, one without rows.
const fixture = JSON.parse(
    readFileSync(new URL('./fixtures/transfers-parity.json', import.meta.url), 'utf8'),
).data as {
    rows: Parameters<typeof valuesByCountry>[0];
    members: TransferMember[];
    expected: {
        valuesByCountry: Record<string, Record<string, number>>;
        lastActualYear: number;
        years: number[];
        countries: TransfersData['countries'];
    };
};

test('the port matches the Python step on the fixture rows', () => {
    const values = valuesByCountry(fixture.rows);
    const asObject = Object.fromEntries(
        [...values].map(([iso3, byYear]) => [
            iso3,
            Object.fromEntries([...byYear].map(([year, value]) => [String(year), value])),
        ]),
    );

    assert.deepEqual(asObject, fixture.expected.valuesByCountry);
    assert.equal(lastActualYear(values), fixture.expected.lastActualYear);

    const built = transfersByCountry(fixture.rows, fixture.members);

    assert.deepEqual(built.years, fixture.expected.years);
    assert.deepEqual(built.countries, fixture.expected.countries);
});

// The same rows as _data/tests/test_transfers.py: a pre-2010 row, a null value and a
// year reported by one country of three.
const row = (iso3: string, year: number | string, value: number | null) => ({
    financingRecipient: `country/${iso3}`,
    time_period: year,
    value,
});
const synthetic = [
    row('AAA', 2009, 99),
    row('AAA', 2010, 10.04),
    row('BBB', 2010, 5.04),
    row('AAA', 2011, 1),
    row('BBB', 2011, null),
    row('CCC', 2010, -3),
    row('CCC', '2011', -4),
    row('AAA', 2012, 7),
];

test('two values for one country and year are refused', () => {
    assert.throws(() => valuesByCountry([row('AAA', '2010', 1), row('AAA', '2010', 2)]), /AAA/);
    // A row without a value holds none.
    assert.doesNotThrow(() => valuesByCountry([row('AAA', '2010', 1), row('AAA', '2010', null)]));
});

test('the port skips early years and nulls and stops where under half report', () => {
    const built = transfersByCountry(
        synthetic,
        ['AAA', 'BBB', 'CCC', 'DDD'].map((iso3) => ({ iso3, name: iso3, group: 'x' })),
    );

    assert.deepEqual(built.years, [2010, 2011]);
    assert.deepEqual(
        built.countries.map((country) => country.values),
        [
            [10.04, 1],
            [5.04, null],
            [-3, -4],
            [null, null],
        ],
    );
});

test('lastActualYear divides by the countries with values, not by the members', () => {
    // Three of six members have values and two of the three report 2012: half of three is
    // 1.5, so 2012 is actual, where half of the six members would be 3.
    const rows = [
        ...['AAA', 'BBB'].flatMap((iso3) => [2010, 2011, 2012].map((year) => row(iso3, year, 1))),
        row('CCC', 2010, 1),
        row('CCC', 2011, 1),
    ];
    const built = transfersByCountry(
        rows,
        ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'].map((iso3) => ({
            iso3,
            name: iso3,
            group: 'x',
        })),
    );

    assert.deepEqual(built.years, [2010, 2011, 2012]);
});

test('the port throws when no row survives', () => {
    assert.throws(
        () => valuesByCountry([row('AAA', 2005, 1), row('AAA', 2012, null)]),
        /no values/,
    );
});

test('the port throws on a time_period that is not a whole year, as int() does', () => {
    for (const year of ['2011.5', 2011.5, '2011-01', '']) {
        assert.throws(() => valuesByCountry([row('AAA', year, 1)]));
    }

    assert.equal(
        valuesByCountry([row('AAA', ' 2011 ', 1)])
            .get('AAA')
            ?.get(2011),
        1,
    );
});

test('parseGroups reads the 75 members of groups.csv, quoted names included', () => {
    const members = parseGroups(
        readFileSync(new URL('../_data/groups.csv', import.meta.url), 'utf8'),
    );

    assert.equal(members.length, 75);
    assert.deepEqual(
        members.find(({ iso3 }) => iso3 === 'COG'),
        { iso3: 'COG', name: 'Congo, Rep.', group: 'insolvent' },
    );
    assert.deepEqual(new Set(members.map(({ group }) => group)), TRANSFER_GROUPS);
});

test('parseGroups skips comments and refuses an unknown group or a broken line', () => {
    assert.deepEqual(parseGroups('# source\niso3,name,group\nAAA,"A ""x"", b",lower-risk\n'), [
        { iso3: 'AAA', name: 'A "x", b', group: 'lower-risk' },
    ]);
    assert.throws(() => parseGroups('iso3,name,group\nAAA,Alpha,nope\n'), /unknown group/);
    assert.throws(() => parseGroups('iso3,name,group\nAAA,Alpha\n'), /2 fields/);
    assert.throws(() => parseGroups('iso3,group\n'), /not iso3,name,group/);
});

/** The definition of a dataset that binds `recipients` and leaves `openRoles` open. */
const definition = (recipients: string[], openRoles: string[] = []) => ({
    roles: { recipient: recipients.map((iso3) => `country/${iso3}`) },
    open_roles: openRoles,
});

/** Every rule `transfersFromRead` finds broken, or none. */
const brokenChecks = (members: string[], spec: unknown) => {
    try {
        transfersFromRead(
            synthetic,
            members.map((iso3) => ({ iso3, name: iso3, group: 'x' })),
            spec,
        );

        return [];
    } catch (error) {
        assert.ok(error instanceof TransfersCheckError, String(error));

        return error.checks;
    }
};

test('transfersFromRead refuses a member outside the ref, one without values, or other roles', () => {
    const [noData] = NO_DATA_ISO3;

    assert.ok(noData !== undefined);
    // Every member is a recipient and has values, or is listed as having none.
    assert.deepEqual(brokenChecks(['AAA', 'CCC', noData], definition(['AAA', 'CCC', noData])), []);
    assert.deepEqual(brokenChecks(['AAA', 'EEE'], definition(['AAA'])), [
        'member_not_in_ref',
        'member_without_values',
    ]);
    assert.deepEqual(brokenChecks(['AAA'], definition(['AAA'], ['provider'])), ['spec_roles']);
    assert.deepEqual(
        brokenChecks(['AAA'], {
            roles: { recipient: ['country/AAA'], provider: ['x'] },
        }),
        ['spec_roles'],
    );
    assert.deepEqual(brokenChecks(['AAA'], undefined), ['spec_roles', 'member_not_in_ref']);
});
