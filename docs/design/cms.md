# Editable site copy with Sanity

Staff at ONE Data edit the site's static text in Sanity and see the change on the site without a developer and without a deploy. A working spike covers the home page's hero and metadata, the header and footer menus, and the footer's statement and contact copy.

This document opens with the approach proposed for the full content inventory, the questions that need an answer, and what ONE Data needs to provide. How the spike works follows under [Reference][].

## Contents

- [Proposed approach][]
- [Open questions][]
- [Requests to ONE Data][]
- [Screenshots][]
- [Reference][]
    - [What the spike builds][]
    - [Request flow][]
    - [How fresh the site is][]
    - [When Sanity does not answer][]
    - [Content model][]
    - [Roles][]
    - [Settings and secrets][]
    - [Rollout and rollback][]
    - [Test plan][]
    - [Run it locally][]

## Proposed approach

Ten decisions carry the design. Each states what is proposed, why, and what it costs or rules out, so that an objection can land before the full build starts.

### 1. Sanity holds copy, and the pages stay in code

Editors change text, labels, links, and, in the full build, images. Each page of the site is a hand-built route, so an editor cannot create a page or move a section. Counts, source lists, and Library artifacts come from the APIs and the database.

This rules out a page builder, where editors compose pages from blocks. [Open questions][] 1 asks whether ONE Data needs one.

### 2. One document per page, made of reusable modules

A page is a singleton, which is one document with a fixed id that the Studio cannot create, duplicate, or delete. Its fields are modules, apart from a section only that page has, which stays a group of fields on the document. A module is an object type defined once in the Studio's schema, with one reader function on the site, and any page document can hold it.

The spike has two modules, `hero` and `seo`, and `homePage` holds one of each. The About page draws the same `Hero` component, so an `aboutPage` would hold the same `hero` module over its own defaults. The module is shaped for the home page in the spike. It requires an introduction and a credit line, and its limits are measured on the home hero. The About hero shows three lines with no introduction and no credit, so those two fields become optional and the limits become the page's to set once a second page holds the module.

This rules out one `page` collection with a free list of modules on each page, where an editor could add a page that has no route, or reorder sections whose order the layout fixes. Repeated items, such as publications, are collections (see [Content model][]).

### 3. Every field has a default in the site's code

The default is the copy the site ships with. A field that Sanity does not hold, or holds empty, of the wrong type, or past its limit, shows its default, and the other fields come from Sanity. With no project configured the site makes no request to Sanity.

- A Sanity outage or a half-filled document leaves every page whole.
- A new field can ship before its content exists.
- Rollback is removing one variable from the service.

The cost is that a new field of a module is written in three places (the schema, the reader, and the defaults). A new module, or a field of `navigation` or `siteSettings`, is also written in the query and the seed.

### 4. Limits come from the layout and are checked twice

A field has a length limit where the design has a fixed box. The hero's panel has a fixed height on desktop, so its headline holds two lines of 20 characters and its introduction 240 characters. The Studio states the limit and refuses to publish past it. The site checks again when it reads, since Sanity enforces no schema on a write through its API. The Studio imports the limits and the address checks from the site's own module (`src/lib/cms/content.ts`), so the two agree.

### 5. The server reads Sanity with one query, cached for 60 seconds

Only the server reads Sanity, so the browser makes no request to it. The dataset is public, so the site holds no token. A webhook on publish expires the cache. Measured on a production build with one instance, a publish showed on the next request with the webhook, and after 43 seconds without it. The bound without the webhook is two minutes.

Two costs come with it. Every page under the site header and footer is rendered again at most once a minute, with the CMS on or off. A new server instance serves the copy built into the image on the first request of each page. [Open questions][] 2 to 4 are about these.

### 6. The Studio is a folder of this repository, hosted by Sanity

`cms/` is a separate package with its own lockfile, deployed with `sanity deploy` to a `*.sanity.studio` address. A schema change, its reader, and its default go in one pull request. The Studio is a static app that talks to Sanity from the editor's browser, so the site serves none of it.

This rules out two other homes. In its own repository a field takes two pull requests merged in order. As a route inside the site, `/studio` is the DFO Studio and the Studio's lockfile names 472 packages the site does not have.

### 7. One Sanity project with two public datasets

`production` serves the live site, and `development` serves the dev deployment and local work. Editors write in `production`, and content does not flow from one to the other. Public means that anyone can read published documents, and that nobody can read drafts or write without signing in. The copy is text the site publishes, so a private dataset would add a read token to guard text that is public.

### 8. Editors hold Sanity's Editor role, on the Growth plan

Growth costs 15 USD per seat per month. The free plan has two roles, Administrator and Viewer, and custom roles need Enterprise. An Editor account edited and published text, labels, links, and the contact address, and was refused the project's tokens, webhooks, CORS origins, and datasets. The control on publishing is the list of people who hold the role. Growth has no approval step beyond the Contributor role, which drafts and cannot publish.

### 9. Preview before publish belongs in the full build

The spike has no preview, so an editor sees a change on the site after publishing it, and the Studio cannot show whether a headline fits the hero. A preview would use Next's draft mode. A secret link from the Studio sets a cookie, and for that browser the site reads drafts with a Viewer token, uncached. It adds one secret (`SANITY_READ_TOKEN`), one route, and Sanity's Presentation tool in the Studio.

### 10. Images start with the publication covers

The spike has no image field. The home page shows no image, and the site's only images are the two publication covers on `/about/publications`, which are files in `public/`. The `publication` type in [Content model][] carries the first image field. Sanity serves images from `cdn.sanity.io`, so a page that shows one makes the visitor's browser call a third party ([Open questions][] 15).

## Open questions

Questions 1 to 4 decide the shape of the build and need an answer before it starts. The others can wait for the part they touch.

1. **Does an editor need to add a page, or reorder a page's sections, without a developer?** The proposed model keeps pages and their layouts in code, and editors change the copy inside them. A yes means a page builder, which is a larger build.
2. **How fast is "live"?** A webhook gives seconds on the instance it reaches and up to two minutes on the others. A new instance serves the built-in copy on the first request of each page. Is that acceptable, or does the site need one of the options in question 4?
3. **How many instances does each service run, and is HTML cached at Cloudflare?** Both decide what "live" means in production. The webhook reaches one instance, each instance keeps its own cache, and the pages carry `s-maxage=60`.
4. **The minute-long period on every page.** The period is what lets a revision turn the CMS on and off with no rebuild. Its costs are 115 of the build's 228 prerendered entries rendering again each minute with the CMS off, and a first request per page per instance that shows the copy built into the image. Two alternatives exist. Passing the project id and dataset to the image build keeps pages without the CMS fully static, makes the built-in page hold the copy as of the build, and ties the switch to a rebuild. Setting `expireTime` in `next.config.ts` makes a page older than it render before it is served, and is untried.
5. **Preview before publish.** Build it in the full rollout, or leave it out and rely on limits?
6. **The hero and long headlines.** The hero's panel has a fixed height on desktop, and a third row of headline is cut off at the top. Keep the two-line limit, or change the hero so that its panel grows?
7. **Should the link-preview image and description follow the hero copy?** The tagline is also written in the link-preview image (`src/app/opengraph-image.tsx`) and its alternative text (`SITE_CARD` in `src/lib/site.ts`), and the root layout's default description restates the introduction, all three in code.
8. **Typed paths.** An editor types the path of an internal link, and a path that names no page leads to the 404 page. Should the Studio offer the site's routes as a list instead?
9. **The first image field.** Publication covers are the site's only images. Is that the place to start, or is an image planned for the home page?
10. **Interface microcopy.** Placeholders, empty states, and error messages in Studio and Get Data. Do they live in the CMS or in code?
11. **Approval.** Is the list of Editors the control, or does policy copy need a Contributor who drafts and an Editor who publishes?
12. **History.** How long must an old version stay restorable? Sanity's retention depends on the plan.
13. **Languages.** Is any copy needed in a language other than English? The schema is cheaper to shape for it before the content exists.
14. **Infrastructure as code.** Does `infra` manage the Sanity project, its webhook, and its CORS origins, or does the script proposed under [Settings and secrets][] do?
15. **Images from Sanity's CDN.** Once a page shows an image from Sanity, is a request from the visitor's browser to `cdn.sanity.io` acceptable, or should the site serve the files itself?

## Requests to ONE Data

1. **The Growth plan for the Sanity project.** The delivery team creates the project and its `production` and `development` datasets, and the Editor role needs Growth. The spike ran on a throwaway project.
2. **Access for the developer.** Add `krzys@huncwot.com` to ONE Data's Sanity organisation as an Administrator. The other members of the delivery team have access.
3. **The editors.** Who edits the site, and how many Editor seats that makes. Each is 15 USD per month.
4. **Three settings on each Cloud Run service** through `infra`, which are `SANITY_PROJECT_ID`, `SANITY_DATASET`, and `SANITY_WEBHOOK_SECRET` as a secret.
5. **An address Sanity can reach** for each environment's `/api/cms/revalidate`, or word that the dev service is closed to the internet.
6. **A decision on who deploys the Studio**, a person or CI, the hostname it is served from, and a deploy token if CI does.
7. **A run on the dev deployment.** Several instances, a start from zero, and Cloudflare in front are untested (see [Test plan][]). Either access to the dev service's logs and settings, or a run of the test plan there by the maintainers.
8. **An answer to [Open questions][] 1 to 4** before the full build starts.

## Screenshots

Taken on a local build, signed in to the Studio as an Editor.

|               | Before                           | After                           |
| ------------- | -------------------------------- | ------------------------------- |
| Hero, desktop | ![](cms/before-hero-desktop.jpg) | ![](cms/after-hero-desktop.jpg) |

| The hero module in the Studio  | The edit being made           | The navigation document        | A link being added            |
| ------------------------------ | ----------------------------- | ------------------------------ | ----------------------------- |
| ![](cms/studio-home-field.jpg) | ![](cms/studio-home-edit.jpg) | ![](cms/studio-navigation.jpg) | ![](cms/studio-link-edit.jpg) |

## Reference

### What the spike builds

Three documents exist once each in the dataset, and the site reads them by fixed id.

| Document       | Holds                                                                                                                                                                | Where it shows                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `homePage`     | A `hero` module (headline as desktop lines and phone lines, introduction, button label and target, and credit line) and an `seo` module (page title and description) | The hero and the metadata of `/`                                |
| `navigation`   | Groups of links (label, address, shown in the header or the footer only), the header buttons, and the legal links                                                    | The header menus and buttons, the footer columns and bottom row |
| `siteSettings` | Funder statement with links, contact email, contact heading, and contact button label                                                                                | The footer, and the contact address on `/ai-policy`             |

The code:

- `src/lib/cms/content.ts` holds the defaults, the limits, the query, and `parseSiteCopy`, which narrows Sanity's answer field by field. Each module has one reader (`hero`, `seo`) that takes the page's defaults.
- `src/lib/cms/loader.ts` reads and caches the copy (`loadSiteCopy`) with `unstable_cache` and a 3 s timeout, as `src/lib/search/catalogueLoader.ts` reads the catalogue. Every render goes through the cached read, whether the CMS is on, off, or failing, so every page carries the cache tag and the period.
- `src/lib/cms/webhook.ts`, behind `src/app/api/cms/revalidate/route.ts`, takes Sanity's webhook. It refuses a call with no signature or one signed more than 30 minutes from the present, reads at most 10 kB, checks the signature with `@sanity/webhook`, and expires the `cms` cache tag.
- `SiteHeader` and `SiteFooter` are server components that load the copy and pass it to `Header` and `Footer`. An editor adds, removes, reorders, and relabels links and sets where each leads: a path of the site, another website, or the contact email. `CmsLink` draws every such link, with router prefetch off for a path an editor typed.
- Three things stay in the components. A group marked as documentation lists the docs corpus's own sections. A link to `/library` is read only inside a group, and shows only in the footer while `LIBRARY_ENABLED` is on. "Privacy settings" is a button of the consent banner.
- `cms/` is the Studio. `schemaTypes/` holds the three documents and `schemaTypes/modules/` the modules. The structure lists the three documents and offers no way to create, duplicate, or delete one.
- `scripts/cms-seed.ts` prints the defaults as Sanity documents for `sanity dataset import`.

### Request flow

```mermaid
flowchart LR
    editor([Editor]) -->|edits and publishes| studio[Sanity Studio]
    studio -->|writes| lake[(Sanity dataset)]
    lake -->|webhook on publish, signed| hook["POST /api/cms/revalidate"]
    hook -->|"revalidateTag('cms')"| data[(Cached read, 60 s, per instance)]
    hook -->|"same tag"| pages[(Rendered pages, 60 s, per instance)]
    visitor([Visitor]) --> pages
    pages -->|"older than 60 s or expired: render"| render[Page render on the server]
    render -->|loadSiteCopy| data
    data -->|"miss or older than 60 s: one GROQ query"| lake
```

- **What.** One GROQ query returns all three documents, with `perspective=published`.
- **When.** A page render calls `loadSiteCopy`. The answer is cached for 60 seconds under the tag `cms`, and the rendered page is kept for the same period. An instance with a warm cache asks Sanity once a minute.
- **Revalidation.** Sanity's webhook fires on create, update, and delete of the three document types and calls `POST /api/cms/revalidate`. The route verifies the signature and expires the tag. The next render reads Sanity again.
- **Which host.** The read goes to the live API (`<project>.api.sanity.io`). The API CDN can answer with the document as it was before the publish that fired the webhook.

### How fresh the site is

Each row is one measurement on `next build` and `next start` locally, with one instance.

| Path                                                   | Result                                                                                                                |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Publish with the webhook                               | The first request after the publish showed the new copy (0.3 s after it).                                             |
| Publish with the webhook turned off                    | The new copy showed 43 s after the publish. One request in between was served the old page.                           |
| A draft that is not published                          | Never shown. The public API does not return drafts.                                                                   |
| A build with no Sanity variables, served with them set | `/`, `/about`, `/ai-policy`, `/docs`, and `/data/roadmap` showed Sanity's copy 62 s after the server's first request. |

- **The two-minute bound.** With no webhook, the cached read lasts 60 seconds and a rendered page lasts 60 seconds, and a page rendered just before the read expires keeps the old copy for its own period.
- **A new instance.** The image is built with no Sanity variables, so its pages hold the built-in copy. On each instance start the first request for each page shows that copy, and the next request shows Sanity's. The last row of the table is this behaviour.
- **An open tab.** The header and footer are a shared layout that a client-side navigation does not fetch again, so a visitor with an open tab can see the old menus until a reload.
- **Several instances.** The webhook reaches one instance, and each keeps its own cache. The others pick the change up on the periodic refresh.

### When Sanity does not answer

| Situation                                                  | What the visitor sees                                                                                                                   |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| No project configured                                      | The built-in copy. No request is made.                                                                                                  |
| The document does not exist                                | The built-in copy.                                                                                                                      |
| A field is empty, missing, or past its limit               | That field's default. The other fields come from Sanity.                                                                                |
| Sanity answers an error or times out (3 s)                 | The last copy this instance read. Before its first good read, the built-in copy.                                                        |
| Sanity is down during the build                            | The build passes and prerenders the built-in copy.                                                                                      |
| An address is not an `https` address or a path of the site | In the funder statement the words show as plain text. A menu link is left out. The credit line and the hero button keep their defaults. |

A failed read logs `cms: the read failed` and is cached for the period, so the instance asks again a minute later.

### Content model

The proposal for the full inventory keeps the spike's shape: one singleton per page, made of modules, and collections for repeated items.

| Type                                                                                                               | Kind       | Holds                                                                        |
| ------------------------------------------------------------------------------------------------------------------ | ---------- | ---------------------------------------------------------------------------- |
| `siteSettings`                                                                                                     | Singleton  | Default SEO, funder statement, contact email and block, banner, and 404 copy |
| `navigation`                                                                                                       | Singleton  | The groups of links, the header buttons, and the legal links                 |
| `homePage`, `aboutPage`, `studioPage`, `libraryPage`, `publicationsPage`, `dataPage`, `sourcesPage`, `roadmapPage` | Singleton  | That page's modules                                                          |
| `hero`, `seo`, and one per kind of section the inventory repeats                                                   | Module     | A section's headings, body copy, button labels, example chips, or prompts    |
| `publication`                                                                                                      | Collection | Title, authors, date, summary, cover, and file or link                       |
| `person`                                                                                                           | Collection | Authors of publications                                                      |
| `sourceProvenance`                                                                                                 | Collection | The editorial description and caveats of a curated source                    |
| `publisher`                                                                                                        | Collection | Name, short name, logo, and link of a data publisher                         |
| `legalPage`                                                                                                        | Collection | AI Transparency and other policy pages, with a last-updated date             |

- **Modules are settled against the inventory.** A section that two pages share becomes a module. A section only one page has stays a group of fields on that page's document.
- **Menus are content, and flags are code.** Editors own the links, their order, and their addresses. Feature flags (`LIBRARY_ENABLED`), the Docs menu, which comes from the docs corpus, and prefetch rules stay in the components.
- **One home for a value.** The contact email is one field. The contact button, any link of kind "contact email", and the AI policy page read it. The header and the footer read the same groups, so a label is edited once.
- **Long rich text needs a renderer.** The About sections and the AI policy would use `@portabletext/react`. The spike's funder statement is one paragraph with links, which `parseSiteCopy` narrows to runs of text.

### Roles

| Persona          | Sanity role   | Plan that has it | Tested                                                                                                                                       |
| ---------------- | ------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Developer, Admin | Administrator | Free and Growth  | Created the project, the datasets, and the webhook, invited a member, and imported the seed.                                                 |
| Editor           | Editor        | Growth           | Edited and published text, labels, links, and the contact address. Refused (401) the project's tokens, webhooks, CORS origins, and datasets. |
| Contributor      | Contributor   | Growth           | Not tested.                                                                                                                                  |

An Editor cannot change the schema in the Studio. The schema is code in `cms/`, and the Studio offers no control for it.

### Settings and secrets

| Name                       | Where                                  | Secret | Value                                                                                  |
| -------------------------- | -------------------------------------- | ------ | -------------------------------------------------------------------------------------- |
| `SANITY_PROJECT_ID`        | Site: local, Cloud Run                 | No     | The project's id. Unset turns the CMS off.                                             |
| `SANITY_DATASET`           | Site: local, Cloud Run                 | No     | `development` or `production`. Defaults to `production`.                               |
| `SANITY_WEBHOOK_SECRET`    | Site: local, Cloud Run. Sanity webhook | Yes    | A random string shared with the webhook. Unset makes `/api/cms/revalidate` answer 404. |
| `SANITY_STUDIO_PROJECT_ID` | Studio: local, CI build                | No     | The project's id. Built into the Studio's JavaScript.                                  |
| `SANITY_STUDIO_DATASET`    | Studio: local, CI build                | No     | The dataset the Studio edits.                                                          |
| `SANITY_AUTH_TOKEN`        | CI, when CI deploys the Studio         | Yes    | A deploy token, read by `sanity deploy`.                                               |
| `SANITY_READ_TOKEN`        | Site, only with preview                | Yes    | A Viewer token that reads drafts.                                                      |

The site reads its variables on the server when it renders, and none is exposed to the browser. The site holds no token that can write to Sanity.

Sanity itself holds the project id, two datasets, one webhook per site environment (URL, dataset, filter `_type in ["homePage", "navigation", "siteSettings"]`, projection `{_id, _type}`, the secret), and a CORS origin for each address the Studio is served from. These were set by hand in the spike. Sanity has no first-party Terraform provider, so the proposal is a checked-in script that creates the webhook and the origins through Sanity's API, run by an Administrator.

### Rollout and rollback

1. Merge the reader. With no variables set, production shows its built-in copy, and its prerendered pages take the 60-second period.
2. `infra` adds the three site variables to the dev service. Seed the `development` dataset. Check the dev site.
3. Deploy the Studio. Add the dev webhook.
4. Repeat for production with the `production` dataset: seed, set the variables, add the webhook.
5. Invite the editors.

Seeding is `node scripts/cms-seed.ts`, which prints the defaults as documents, and `sanity dataset import --missing`, which writes the ones that do not exist. Editors then open the Studio on the current copy. Between a deploy and the seeding the site shows its built-in copy, since every field falls back.

A schema change merges on the site first, since the reader ignores a field it does not ask for, and the Studio deploy follows. `sanity deploy` needs a `studioHost` in `cms/sanity.cli.ts` once the hostname is chosen, and CI needs a job that typechecks and builds `cms/`, which the site's lint and typecheck leave out.

Rollback is removing `SANITY_PROJECT_ID` from the service. The next revision makes no request to Sanity and shows the built-in copy within a minute. A bad edit is rolled back in the Studio, which keeps each document's history.

### Test plan

Run locally against a throwaway Sanity project on the Growth trial, with one Administrator and one Editor account.

Passed:

- `just check`: provenance, lint, typecheck, test, build, and the Studio replays.
- As an Editor in the Studio: change the hero headline and button label, the contact address, and the funder statement with a new link in it, add a legal link to another website, publish each, and see each on the site.
- A required field left empty is refused at publish.
- A webhook sent by Sanity itself to the local server, on the dev server and on a production build.
- The route refuses a wrong secret, a changed body, and a missing signature with 401, and answers 404 with no secret set. Unit tests cover those, a signature older than 30 minutes, and a body over 10 kB (413).
- The periodic refresh alone, on a production build.
- A build with no Sanity variables, served with them set, as the Docker image is built and run.
- A build and a server with a project id that does not exist. The build passes and every page shows the built-in copy.
- The parser, the cache, the cached failure, the last-copy fallback, and the webhook, in 25 unit tests in `src/lib/cms/test`.
- The limits at their bounds, with no clipping in the hero at 1440 by 900 and 1280 by 720, and no overlap in the header or overflow in the footer from 1440 to 390 px wide.

Not tested, and why:

- **Several server instances.** The local server is one process.
- **A cache in front of the site.** There is no Cloudflare locally.
- **The Contributor role, and an Editor trying to deploy a Studio.** One low-privilege account was available, and no Studio was deployed.
- **`sanity deploy`.** It publishes the Studio at a public address, which waits for the hosting decision. The Studio was built with `sanity build` and run with `sanity dev`.
- **An image on a page.** The spike has no image field.
- **A network failure to Sanity on a running server.** The unknown-project test exercises an HTTP error on a real server. A timeout and a refused connection are covered by unit tests with a stubbed `fetch`.
- **Sanity's retry of a failed webhook.** The 30-minute limit on a signature's age rests on Sanity's documented retry window.

### Run it locally

```sh
# The Studio
cd cms
cp .env.example .env        # set SANITY_STUDIO_PROJECT_ID and SANITY_STUDIO_DATASET
pnpm install
pnpm exec sanity login
pnpm dev                    # http://localhost:3333

# In a second shell, from the repository root: seed the dataset with the site's copy
node scripts/cms-seed.ts > /tmp/dfo-cms-seed.ndjson
(cd cms && pnpm exec sanity dataset import /tmp/dfo-cms-seed.ndjson --dataset development --missing)

# The site, from the repository root
SANITY_PROJECT_ID=<id> SANITY_DATASET=development just dev
```

[Proposed approach]: #proposed-approach
[Open questions]: #open-questions
[Requests to ONE Data]: #requests-to-one-data
[Screenshots]: #screenshots
[Reference]: #reference
[What the spike builds]: #what-the-spike-builds
[Request flow]: #request-flow
[How fresh the site is]: #how-fresh-the-site-is
[When Sanity does not answer]: #when-sanity-does-not-answer
[Content model]: #content-model
[Roles]: #roles
[Settings and secrets]: #settings-and-secrets
[Rollout and rollback]: #rollout-and-rollback
[Test plan]: #test-plan
[Run it locally]: #run-it-locally
