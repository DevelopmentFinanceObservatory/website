// `pnpm register [slug...]`: stores the definitions in app/<slug>/_data/refs.json with DFO, so the
// build can read each dataset by its id. Without a slug it takes every page. Run it once after a
// refs.json changes. It is safe to run again. DFO allows an address 20 definitions a minute, and
// the build's client waits for the next minute once they are spent.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { createBuildClient } from '../lib/buildRead.ts';
import type { Ref } from '../lib/liveRead.ts';

import { register } from './register-refs.mts';

const APP_DIR = path.join(import.meta.dirname, '..', 'app');
const refsOf = (slug: string) => path.join(APP_DIR, slug, '_data', 'refs.json');
const asked = process.argv.slice(2);
const slugs =
    asked.length > 0 ? asked : readdirSync(APP_DIR).filter((slug) => existsSync(refsOf(slug)));

try {
    const refs = slugs.flatMap((slug) => {
        // `pnpm check:data` holds refs.json to this shape.
        const { data } = JSON.parse(readFileSync(refsOf(slug), 'utf8')) as {
            data: Record<string, Ref>;
        };

        return Object.values(data);
    });
    const { stored, held } = await register(createBuildClient(), refs);

    console.log(
        `register: ${slugs.join(', ')}: DFO stored ${stored} definitions and held ${held} already.`,
    );
} catch (error) {
    console.error('register:', error);
    process.exit(1);
}
