# Prototypes

A static Next.js app served at `developmentfinance.org/prototypes`. Each prototype is one MDX page with its own React components. A page reads its figures from DFO when the app builds, through the DFO SDK, and the repository keeps only the datasets it reads and the inputs that come from outside DFO. The app imports the site's fonts, styles and components from `../src`, builds to static files, and deploys to a Cloudflare Worker from the `prototypes` branch, rebuilt every day, so a prototype ships without a website release.

## Set up

Install at the repository root first, then here. The app runs on the root install's `next`, `react` and `typescript`. `pnpm-workspace.yaml` here makes `prototypes/` its own pnpm workspace, so the install here uses this directory's lockfile and `.npmrc` and ignores the root's pnpm settings. `pnpm build` and `pnpm read` also need [uv](https://docs.astral.sh/uv/), which runs `debt-thresholds`' Python pipeline.

```sh
pnpm install            # at the repository root
cd prototypes
pnpm install
pnpm dev                # http://localhost:3000/prototypes/
```

Work on prototypes from the `prototypes` branch, which is dev plus `prototypes/`. Branch from it and open the pull request into it. `prototypes/` lives on `prototypes` alone: dev holds none of it, and the sync workflow refuses a dev change that adds or edits a file there.

## Start a prototype

```sh
pnpm new debt-diagnostic "Debt diagnostic"            # TypeScript refs step
pnpm new debt-diagnostic "Debt diagnostic" --python   # Python refs step
pnpm read                                             # reads DFO into .build-data/
pnpm dev
```

`pnpm new` copies `template/` to `app/<slug>/`, writes the slug wherever the template says `__SLUG__` (the page, its build read's name and `refs.json`), and adds an entry dated today to the top of `registry.ts`. Write the entry's `summary` there. The index lists the registry entry and the page's metadata reads it, so each title and summary lives in one place. A slug is lowercase letters, digits and dashes. The new page builds as it stands: it reads the committed dataset in `refs.json` and charts one provider's ODA. `pnpm read` finds its `_lib/build.ts` by its path, so nothing else needs registering. To have `pnpm check:live` check it after a deploy, add its slug to `PAGES` in `scripts/check-live.mts`.

```text
app/debt-diagnostic/
  page.mdx                      the write-up; renders the server components
  _components/Built.tsx         server components that read the build's data with readBuilt
  _components/SeriesChart.tsx   a client component; replace it with your own
  _lib/build.ts                 the page's BuildPage: its DFO reads and what it derives from them
  _data/refs.json               the reads the build makes, committed
  _data/fetch.mts               the refs step that rewrites refs.json (fetch.py with --python)
```

Folders starting with `_` become no route. `template/` sits outside `app/`, so it is type-checked and skipped by the build.

## Read DFO at build

A page's figures come from the build. Its `_lib/build.ts` default-exports a `BuildPage` (`lib/buildRead.ts`) named after the page's directory, whose `build` does all the page's DFO work, mostly through `readNewest(page, sources, derive)`. That reads each source at DFO's latest version through `readSources` (`lib/liveRead.ts`), with no fallback, and hands the rows and datasets to `derive`. A source is a dataset of the page's `_data/refs.json`, which `sourceOf(refs.data, key)` looks up. `pnpm read` (`scripts/read.mts`) imports every `app/*/_lib/build.ts`, runs each page's `build` in one Node process through one lane, and writes each result to `.build-data/<page>.json` (`lib/buildData.ts`), which git ignores. `pnpm build` runs it before `next build`, so a failed read or a derivation that refuses its rows stops the build, naming the page, and production keeps the last good deploy.

The page's server components read the file through `readBuilt(page)`, and client components take what they need as props:

```tsx
import page from '../_lib/build.ts';
import SeriesChart from './SeriesChart';

import { readBuilt } from '#lib/buildData.ts';

export const BuiltSeries = async () => {
    const { value } = await readBuilt(page);

    return <SeriesChart series={value} />;
};
```

Under `next build` a missing file is an error naming `pnpm read`. Under `next dev` a missing file runs the page's `build` once and writes it, so delete `.build-data/` or run `pnpm read` for newer figures. The result carries `value`, `retrieved` (UTC, for the page to print) and, per source, the ids and versions of the datasets read (the inputs' for a derived dataset). The part of the page the build's figures fill carries `data-read-tier="built"` and `data-read-live="built"`, which `pnpm check:live` reads.

A read asks DFO for the dataset's latest version (`POST /v2/datasets/{id}/versions`), then takes that version's rows. DFO builds a version that is due before it answers, so a read never returns figures DFO holds to be out of date, and each read may take 10 minutes (`BUILD_TIMEOUT_MS`), since the build is often the first reader after DFO takes in new data. A read that fails with an error the client marks retryable, such as `service_unavailable` from a build job that failed while DFO was busy, is taken again within those 10 minutes, up to 4 times in all (`READ_ATTEMPTS`). When DFO stores a newer version between two reads of one dataset, the page reads every source once more before it derives a figure, and a dataset at two versions after that stops the build.

A version's warnings can say that DFO left out rows, such as the figures of a provider without a deflator. A read refuses such a version (`LEFT_OUT_CODES`, `lib/liveRead.ts`) unless its source names the warning in `expects`, and the build logs each expected one with the counts DFO states.

DFO counts an anonymous address's requests: 60 version requests and lists of a dataset's options (`GET /v2/datasets/{id}/options`) a minute together, of which 10 version requests may start a build, and 20 stored definitions a minute. An options answer from an edge cache counts nothing. Reading a dataset, a version, its rows or a graph node is free. DFO refuses an anonymous caller a build of more than about 300,000 rows or 150 requests to its sources with 401 `unauthenticated` and the cause `build_over_anonymous_cap`. A page that needs more splits the dataset, by recipient for example. Build reads use their own anonymous client on the production API, one lane of four reads at once across every page (`READ_CONCURRENCY`), and a pacer (`lib/pacing.ts`) that holds a request once DFO reports the minute's allowance spent.

Every page reads this way. A build-read page commits no DFO figures. Its `_data/` holds the datasets it reads and the inputs from outside DFO, such as `fragility-finance`'s `fragility-2026.tsv`. A JSON file there other than `refs.json` names the sources outside DFO it comes from in `provenance.outside`, and `pnpm check:data` refuses one that does not (`build_page_not_outside`). Quotes and figures from outside DFO, such as `hiv-financing`'s KFF and UNAIDS quotes, stay in the page's code.

### Run a Python pipeline at build

`debt-thresholds` computes its 2025 view with the Python pipeline its data step runs, so the page shows what the step computes with no port to TypeScript. Its `build` starts `_data/build.py` with `uv run --script` (`_lib/pipeline.ts`), which reads every dataset in `refs.json` at its latest version, one request at a time, and prints the view and the version of each read as JSON. The child holds one slot of the build's lane while it runs, so the build's bound of four reads at once holds. Its requests pass no pacer, so its client waits and sends a refused request again, up to 8 times. It reads nothing else over the network: the WEO series, US rate, IDA status and capacities come from files the data step committed (`weo-2025.json`, `reference.json`, `capacity.csv`). A failed read, a refused check or a child that exits non-zero fails the build, naming the page, with the end of the child's log.

The 2024 view comes from outside DFO, from the World Bank's IDS bulk files as the Internet Archive saved them and IMF WEO October 2025 through bblocks, so the data step commits it as `thresholds-2024.json`, and the page puts it together with the built 2025 view (`_lib/views.ts`). The page's net transfers are a TypeScript `readNewest` of the `transfers` dataset, joined to the 75 countries in `groups.csv`.

## Register a dataset

`_data/refs.json` is the page's query config, the datasets its build reads. A dataset is an immutable definition, and its `spec_` id is the hash of that definition, so a page asks the same question on every build and only the version of the answer moves. A new page's refs step asks DFO its questions and writes the dataset each answer names:

```sh
pnpm data debt-diagnostic        # ask the step's QUESTIONS and rewrite refs.json
```

This runs `_data/fetch.mts` with Node, or `_data/fetch.py` with `uv run`. Without a key both SDKs call the API anonymously, under a per-IP quota, which is enough for one step. Asking a question stores its definition with DFO. To change a dataset, such as its years, its places or the steps of a derived one, post the edit to `POST /v2/datasets` as `{ "base": "<id>", "set": { ... } }`, then write the id and definition it answers into `refs.json`.

DFO keeps a definition for 12 months after its last use. `pnpm register` stores every definition in `refs.json` files with DFO again, so a build can read a dataset DFO does not hold:

```sh
pnpm register                    # every page
pnpm register debt-diagnostic    # one page
```

It posts each definition with its id, a derived dataset's inputs before it, and DFO refuses one that does not hash to its id. Running it again changes nothing. Run it when a build's read answers `not_found`.

`#lib/*` maps to `lib/*` (the `imports` field in `package.json`), so the same import works from `template/` and from `app/<slug>/`. Node files here end in `.mts` because the package has no `"type"` field, and a `.ts` file run by Node would load with a warning.

`debt-thresholds`' step (`pnpm data debt-thresholds`) writes the page's inputs from outside DFO and leaves `refs.json` alone. `--refresh` reads the US rate and IDA status again, and `--out <dir>` writes a trial run into another folder.

In Python, the script carries its own dependencies as PEP 723 inline metadata, and uv installs them in a cached environment:

```python
# /// script
# requires-python = ">=3.12"
# dependencies = ["development-finance"]
# [tool.uv.sources]
# development-finance = { path = "../../../vendor/development_finance-0.12.0-py3-none-any.whl" }
# ///
```

### The envelope

Every JSON file under `app/*/_data/` has this shape:

```json
{
    "provenance": {
        "sdk": "development-finance==0.12.0",
        "query": "debt-diagnostic reads",
        "retrieved": "2026-11-19T09:30:00.000Z"
    },
    "data": {}
}
```

`sdk`, `query` and `retrieved` are required, and a build-read page's data from outside DFO adds `outside`, the list of its sources. `writeDataFile` (`lib/dataFile.mts`) stamps the SDK version from the installed client and the time in UTC, and a Python step writes the same fields by hand. `pnpm check:data` fails on a data file without the three required fields, and CI runs it.

`refs.json`'s `data` maps each read key to its dataset's id and definition:

```json
{
    "germany-kenya": {
        "dataset": "spec_...",
        "question": "ODA from Germany to Kenya",
        "definition": { "identity_version": 2 }
    }
}
```

`question`, `code` (a source's series code) and `sentence` (DFO's wording of the dataset) are optional and say what the definition reads. A derived dataset's definition names its input datasets by id in `inputs`, and its steps in `steps`. `pnpm check:data` requires each entry to have a well-formed id and a version 2 definition that hashes to that id, as DFO derives it, and the file to hold every input a definition names. Each problem prints with a code such as `input_missing`.

## Check for newer data in the browser

`oda-counts`, `fragility-finance` and `hiv-financing` show the build's figures first, then ask DFO after paint whether it stores a newer version of any base dataset the build read (`refreshIfNewer`, `lib/storedCheck.ts`), one free, edge-cached request per dataset. When one changed, the page reads every source again at its latest version and swaps the figures in. A check or a read that fails or takes longer than 10 seconds leaves the built figures on the page. The page puts the outcome on the root of the part it derives as `data-stored-check`: `checking`, then `unchanged`, `refreshed` or `failed`.

`oda-counts` also converts in the browser when a reader picks another currency or base year. It posts an edit of each series' unit to `POST /v2/datasets`, then reads the dataset the answer names. Nine series make nine definitions, so DFO's 20 a minute for an address allows about two picks a minute of units the page does not hold yet. The browser client shares the pacer's rules (`pacer`, `lib/pacing.ts`), and a pick DFO refuses for its allowance says so on the page.

The pages call `https://developmentfinance.org/v2` from every host. Any origin may read datasets there, while DFO refuses a `POST` from another origin. Under `pnpm dev`, `pnpm preview` and a workers.dev preview, a pick therefore says the figures could not be converted, and a page that finds newer data keeps its built figures. Check both on the deployed site.

## Write the page

`page.mdx` is Markdown with JSX. It takes its metadata from the registry and its figures from the server components:

```mdx
import { prototype, prototypeMetadata } from '../../registry';

import { BuiltSeries, Citation, Retrieved } from './_components/Built';

export const entry = prototype('debt-diagnostic');
export const metadata = prototypeMetadata(entry);

<BuiltSeries />

Source: <Citation />. Read from the [Development Finance Observatory](https://developmentfinance.org/data) on <Retrieved />.
```

Link to the main site with absolute URLs such as `https://developmentfinance.org/data`. The app's `basePath` turns a root-relative link into `/prototypes/data`, which does not exist. `SourceLink` writes absolute URLs here. `pnpm check:dist` fails on any link, image or CSS `url()` in the build that leaves `/prototypes/` or names a missing file.

Every page carries the site's own header and footer (`src/components/organisms/Header` and `Footer`), as `src/app/(site)/layout.tsx` does. They build their links with `siteHref` from `src/lib/site.ts`, which returns the path unchanged on the website and an absolute `https://developmentfinance.org/...` URL here, because `next.config.ts` sets `NEXT_PUBLIC_SITE_LINK_ORIGIN`. Their buttons load the site page in full, and no menu entry is marked current. The header is fixed, so a page's first block starts below it: the index opens with the site's dark `PageHero`, which also turns the header light, and MDX pages pad their top through `components/Prose`. The account button asks the site's `/api/auth` for the session, which answers in production because the Worker shares the site's origin. Locally the request fails with a 404 and the button stays in its signed-out state. Every page also loads the site's consent manager and GA4 tag through `src/components/atoms/Analytics`, and `pnpm check:dist` fails on a page without the consent scripts. The consent manager shows and stores the visitor's site-wide choices. GA4 records page views under `/prototypes/` on developmentfinance.org only, with cookies once the visitor consents and as cookieless pings until then, as on the site. GA4 also counts every URL change made through the history API as a page view, so a prototype keeps its state out of the address bar and puts it in the links it offers, as the debt-thresholds page's copy-link button does.

Shared components import from `@/components/...` as in the site. Interactive ones need `'use client'` in your component file. Some shared components work only inside a client component. `StatTiles` calls `revealIndex` from a client module, and its tiles stay hidden until the site's `useReveal` hook marks them. Wrap such a component in a small client component of your own that calls `useReveal`, and use the wrapper from MDX.

## Dependencies

There is one copy of `next` and `react`, the root's. A second copy under `prototypes/node_modules` would load two Reacts and two Next routers, which breaks hooks and `<Link>`. So `package.json` here lists only what the site lacks, `.npmrc` turns off automatic peer installs, and `pnpm check:deps` fails when `next`, `react`, `react-dom` or their types appear here, or when `@next/mdx` differs from the root's `next` version. Add a package with `pnpm add -D <name>@<version>` here. This folder has its own lockfile and is not a pnpm workspace.

## Build and preview

```sh
pnpm test && pnpm check:data && pnpm typecheck && pnpm build && pnpm check:dist
pnpm preview            # wrangler dev on dist/, http://localhost:8787/prototypes/
pnpm preview --port 8798   # when 8787 is taken
```

`pnpm build` runs `pnpm read`, then `next build`, then moves the export to `dist/prototypes/` and copies `edge/_headers` and `edge/_redirects` to `dist/`. `pnpm preview` serves `dist/` as the Worker does in production, including trailing-slash redirects and the 404 page. Rebuild before previewing a change.

## Deploys and previews

`.github/workflows/deploy-prototypes.yml` builds and deploys the app from the `prototypes` branch, and the website's deploy workflows ignore `prototypes/`. Nothing on dev or main builds prototypes.

- A push to `prototypes` that touches `prototypes/`, `src/`, the root manifest or the workflow deploys to `developmentfinance.org/prototypes` with `wrangler deploy`, then checks that `/prototypes/` serves this app, that the site root still serves the website, and that each page in `scripts/check-live.mts` serves this run's build on its expected tier. There is no approval step.
- A ready pull request into `prototypes` that touches the same paths builds the app and runs the checks. When the secrets are set it uploads a preview version under the alias `pr-<number>` and writes its workers.dev URL to the job summary. Draft pull requests skip.
- `.github/workflows/prototypes-daily.yml` dispatches the deploy on `prototypes` at 05:17 UTC every day, so the pages carry DFO's latest data. A failed read fails the build without deploying, and the last deploy stays live. GitHub mails a failed scheduled run to whoever last edited its schedule.
- `.github/workflows/prototypes-sync.yml` merges every push to dev into `prototypes`, keeping `prototypes/` as `prototypes` has it, and dispatches the deploy, so the build uses dev's `src/`. A rerun dispatches the deploy again unless one of the head is queued, running or succeeded. When the merge conflicts outside `prototypes/`, or changes a workflow file, which the workflow's token may not push, it opens a pull request from `sync/dev-into-prototypes` into `prototypes` for a person to finish. Merge that pull request with "Create a merge commit": it makes dev's commits ancestors of `prototypes`, so later syncs merge from a current base and meet fewer of the same conflicts.

The daily and sync workflows run from dev, since GitHub runs schedules and dispatches only from workflow files on the default branch, and dev holds `deploy-prototypes.yml` identical to the copy on `prototypes`. The deploy workflow reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from GitHub environments. The deploy job runs in `prototypes`, limited to the `prototypes` branch, with a token that has Workers Scripts edit on the account and Workers Routes edit and Zone read on `developmentfinance.org`. The preview job runs in `prototypes-preview` with a token that has Workers Scripts edit only. A Cloudflare token cannot be limited to preview uploads, so the preview token can also deploy the Worker. An environment without its own secrets reads the repository-level ones. Without any, previews are skipped and a deploy fails naming the missing secret. `wrangler.jsonc` holds the Worker's name, route and assets settings.

## SDK versions

Prototypes use one release of both SDKs, 0.12.0, whose clients read `/v2`: `@developmentfinance/client` for the build's reads, the browser reads and the TypeScript steps, and `development-finance` for the Python ones. `vendor/` holds both packages, `package.json` names the npm one by its path, and each Python step's PEP 723 header names the wheel in `[tool.uv.sources]`. `vendor/development-finance.provenance.json` records the sdk commit that built them and the apis commit whose contract they follow. The website vendors its own client in the root `vendor/`. The two do not meet, because the prototypes build and steps run in Node outside the website's bundle and `prototypes/node_modules` holds this one for everything under `prototypes/`. To move to another release, replace both files, the paths that name them and the provenance record, and move `exclude-newer` in `debt-thresholds`' `_data/build.py` forward.
