/**
 * The header and up to the first 20 rows of each seed, as `dbt/seeds/` in the public repository
 * DevelopmentFinanceObservatory/pipelines has them.
 */
import { readFileSync } from 'node:fs';

export type SeedName = 'weo' | 'dac1' | 'dac2a' | 'ids';

export const seedFixture = (name: SeedName): string =>
    readFileSync(new URL(`./fixtures/seeds/${name}.csv`, import.meta.url), 'utf8');
