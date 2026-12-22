import { exportComponentOwners } from '../db/component-owners.ts';
import { runJob } from '../db/job-errors.ts';
import { openPool } from './open-pool.ts';

const main = async (): Promise<number | void> => {
    const path = process.argv[2];

    if (!path || process.argv.length !== 3 || path.startsWith('-')) {
        console.error('Usage: node scripts/export-component-owners.ts OUTPUT.json');

        return 1;
    }

    const { pool, close } = await openPool();

    try {
        await exportComponentOwners(pool, path);
    } finally {
        await close();
    }
};

void runJob(main);
