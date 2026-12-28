// The refs step, run by hand with `pnpm data <slug>`. It asks DFO each of QUESTIONS and writes the
// dataset each answer names, with its definition, to refs.json, which git keeps as the page's
// query config and the page's build reads (../_lib/build.ts). Asking stores the definition with
// DFO. A definition never changes, so the step runs again only for another question. A
// definition edited or written by hand goes to DFO with `pnpm register <slug>`.
import { Client } from '@developmentfinance/client';

import { writeDataFile } from '#lib/dataFile.mts';
import { type Ref, versionOf } from '#lib/liveRead.ts';

/** The question behind each read. `deriveSeries` (../_lib/build.ts) takes rows by
 *  `financingProvider`, which this answer has. */
const QUESTIONS = { series: 'OECD headline ODA by provider' };

// Without a key the client calls the API anonymously, under a per-IP quota.
const client = new Client({ dataApi: 'v2' });
const data: Record<string, Ref> = {};

for (const [key, question] of Object.entries(QUESTIONS)) {
    const answer = await client.search(question);

    console.log(String(answer));

    const dataset = await answer.fetch();
    const { specId } = versionOf(dataset);
    const { definition } = (await client.request('GET', `/datasets/${specId}`)).json() as Ref;

    data[key] = { dataset: specId, question, sentence: dataset.sentence, definition };
}

writeDataFile(new URL('./refs.json', import.meta.url), { query: '__SLUG__ reads', data });
