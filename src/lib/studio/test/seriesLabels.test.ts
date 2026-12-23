/**
 * `seriesLabels.ts`: a whole part or entry every series name shares is
 * dropped and reported, text inside a name is never cut, and names that
 * would lose what tells them apart are left alone.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { legendLabels, splitLabels } from '../seriesLabels.ts';

const who = (category: string) =>
    `Health expenditure as a share of a reference expenditure aggregate [Health expenditure category=${category}, Reference expenditure category=Current health expenditure] / Kenya`;

test('a WHO series drops the shared indicator, key and country', () => {
    assert.deepEqual(
        splitLabels([
            who('Domestic general government health expenditure'),
            who('Domestic private health expenditure'),
            who('External health expenditure'),
        ]),
        {
            names: [
                'Domestic general government health expenditure',
                'Domestic private health expenditure',
                'External health expenditure',
            ],
            dropped: [
                'Health expenditure as a share of a reference expenditure aggregate',
                'Reference expenditure category=Current health expenditure',
                'Kenya',
                'Health expenditure category',
            ],
        },
    );
});

// Each row is the labels and, when they shorten, the names they shorten to.
const rows: [labels: string[], expected?: string[]][] = [
    [['United States of America', 'United Kingdom', 'United Arab Emirates']],
    [['South Africa', 'South Sudan']],
    [['Republic of Korea', 'Republic of Moldova']],
    [['Korea, Republic of', "Korea, Democratic People's Republic of"]],
    [['Asian Development Bank', 'African Development Bank', 'Inter-American Development Bank']],
    [['ODA loans', 'ODA loan guarantees']],
    [['Lower middle income countries', 'Upper middle income countries']],
    [['Spending FY2023', 'Spending FY2024']],
    [['Health aid, 2015', 'Health aid, 2024']],
    [
        [
            'Deaths from road injuries (per 100,000 men)',
            'Deaths from road injuries (per 100,000 women)',
        ],
    ],
    [
        [
            'Official development assistance (net disbursements, % of GNI) / Germany',
            'Official development assistance (grant equivalents, % of GNI) / Germany',
        ],
        [
            'Official development assistance (net disbursements, % of GNI)',
            'Official development assistance (grant equivalents, % of GNI)',
        ],
    ],
    [
        ['Loans / Kenya', 'Loan guarantees / Kenya'],
        ['Loans', 'Loan guarantees'],
    ],
    [
        ['United States of America / Kenya', 'European Union institutions / Kenya'],
        ['United States of America', 'European Union institutions'],
    ],
    [
        [
            'Maternal deaths (per 100,000 live births) / Kenya',
            'Maternal deaths (per 100,000 live births) / Ghana',
        ],
        ['Kenya', 'Ghana'],
    ],
    [
        ['Water services [Location=Urban] / Kenya', 'Water services [Location=Rural] / Kenya'],
        ['Urban', 'Rural'],
    ],
    [
        ['Child mortality [Age=Under 5, Sex=Male]', 'Child mortality [Age=Under 5, Sex=Female]'],
        ['Male', 'Female'],
    ],
    // Only a part's last bracket group lists entries.
    [
        ['GDP [constant 2015 US$] [Sex=Male]', 'GDP [constant 2015 US$] [Sex=Female]'],
        ['Male', 'Female'],
    ],
    [
        ['Pop [A=1] [B=2]', 'Pop [A=1] [B=3]'],
        ['2', '3'],
    ],
    // A part is shared only where every label holds it in the same place.
    [['China / India', 'India / Kenya']],
    [
        [
            'Spend [Unit=USD / capita, Sex=Male] / Kenya',
            'Spend [Unit=USD / capita, Sex=Female] / Kenya',
        ],
        ['Male', 'Female'],
    ],
    [
        ['Aid (USD / capita) / Kenya', 'Debt (USD / capita) / Kenya'],
        ['Aid (USD / capita)', 'Debt (USD / capita)'],
    ],
    // Dropping what these share would leave the second name empty.
    [['Infant mortality [Age=Under 1, Sex=Male]', 'Infant mortality [Age=Under 1]']],
];

for (const [labels, expected = labels] of rows) {
    test(`only whole shared parts go: ${labels.join(' | ')}`, () => {
        assert.deepEqual(legendLabels(labels), expected);
    });
}

test('shared parts go and each remaining entry keeps its key', () => {
    assert.deepEqual(
        splitLabels([
            'Spend [scheme=Public health, unit=USD] / Kenya',
            'Spend [scheme=Private care, unit=EUR] / Kenya',
        ]),
        {
            names: ['Public health, unit=USD', 'Private care, unit=EUR'],
            dropped: ['Spend', 'Kenya', 'scheme'],
        },
    );
});

test('names with nothing in common are left alone', () => {
    assert.deepEqual(splitLabels(['Kenya', 'Ghana']), { names: ['Kenya', 'Ghana'], dropped: [] });
});

test('a lone series is left alone', () => {
    assert.deepEqual(legendLabels(['Health expenditure / Kenya']), ['Health expenditure / Kenya']);
});

test('an empty name leaves every name whole', () => {
    const labels = ['Spend / Kenya', ''];

    assert.deepEqual(legendLabels(labels), labels);
});

test('cutting that would make two names the same leaves them whole', () => {
    const labels = ['Spend [USD] / Kenya', 'Spend / USD / Kenya'];

    assert.deepEqual(legendLabels(labels), labels);
});
