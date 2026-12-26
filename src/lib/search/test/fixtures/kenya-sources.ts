import type { PartSource } from '../../types.ts';

export const request = {
    kind: 'dataset_resubmit' as const,
    entries: [],
    raw_query: 'ODA to Kenya in 2024',
};

/** The rows the API served for "ODA to Kenya" (2024), requests shortened. */
export const kenya: PartSource[] = [
    {
        key: 'provenance/OECDCreditorReportingSystem',
        label: 'OECD Creditor Reporting System (CRS)',
        kind: 'equivalent',
        current: false,
        status: 'greyed',
        reason: 'no_data',
        measure_differs: false,
    },
    {
        key: 'provenance/OECDDAC2A',
        label: 'OECD DAC2a',
        kind: 'equivalent',
        current: true,
        status: 'offered',
        measure_label: 'net disbursements (bilateral flows)',
        measure_differs: false,
        years: { first: 2024, last: 2024 },
        series: 2,
    },
    {
        key: 'dataset/InternationalAidTransparencyInitiative',
        label: 'IATI',
        kind: 'equivalent',
        current: false,
        status: 'offered',
        measure_label: 'disbursements',
        measure_differs: true,
        years: { first: 2022, last: 2024 },
        series: 1,
        caveats: ['overlapping_reporters', 'unnamed_code'],
        request,
    },
];
