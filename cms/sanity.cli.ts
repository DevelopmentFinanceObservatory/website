import { defineCliConfig } from 'sanity/cli';

const projectId = process.env.SANITY_STUDIO_PROJECT_ID;
const dataset = process.env.SANITY_STUDIO_DATASET;

// Checked here as well as in sanity.config.ts, so `sanity build` and
// `sanity deploy` stop before they ship a Studio that names no dataset.
if (!projectId || !dataset) {
    throw new Error('Set SANITY_STUDIO_PROJECT_ID and SANITY_STUDIO_DATASET (cms/.env.example).');
}

export default defineCliConfig({ api: { projectId, dataset } });
