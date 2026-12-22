import { exportComponentOwners } from '../db/component-owners.ts';
import { openPool } from './open-pool.ts';

const main = async (): Promise<void> => {
    const path = process.argv[2];

    if (!path || process.argv.length !== 3 || path.startsWith('-')) {
        throw new Error('Usage: node scripts/export-component-owners.ts OUTPUT.json');
    }

    const { pool, close } = await openPool();

    try {
        await exportComponentOwners(pool, path);
    } finally {
        await close();
    }
};

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Share owner export failed.');
    process.exitCode = 1;
});
