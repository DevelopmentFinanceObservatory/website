# Editable site copy with Sanity

Staff at ONE Data edit the site's static text in Sanity and see the change on the site without a developer and without a deploy. This document reports a working spike and proposes the design for the full content inventory. It lists what ONE Data needs to provide in [Requests to ONE Data][] and what needs a decision in [Open questions][].

## Contents

- [Summary][]
- [What the spike does][]
- [Screenshots][]
- [Request flow][]
- [How fresh the site is][]
- [When Sanity does not answer][]
- [Content model][]
- [Where the Studio lives][]
- [Roles and plan][]
- [Datasets, seeding, and first deploy][]
- [Draft, published, and preview][]
- [Settings and secrets][]
- [Rollout and rollback][]
- [Images][]
- [Findings][]
- [Test plan][]
- [Requests to ONE Data][]
- [Open questions][]
- [Run it locally][]

## Summary

- The site reads its copy from Sanity on the server with one query, caches it for 60 seconds, and reads it again at once when Sanity reports a publish.
- Every field has a default in the site's code, which is the copy the site ships with. With no Sanity project set the site makes no request and shows that copy. Two things change for a site with the CMS off. Every prerendered page under the site header and footer is rendered again at most once a minute, and each new server instance serves the page built into the image on the first request of each page. See [How fresh the site is][].
- The Studio is a separate package in `cms/`, hosted by Sanity. The site gains one dependency, `@sanity/webhook`, which verifies the webhook's signature.
- Measured once each on a production build with one instance: a publish showed on the next request (0.3 s) with the webhook, and after 43 s on the periodic refresh alone. The bound without the webhook is two minutes.
- An Editor account changed the hero, added a link to a menu, changed the funder statement and its links and the contact address, and published. It was refused the project's tokens, webhooks, CORS origins, and datasets.
- The spike has no image field. Home shows no image, and the site's only images are the two publication covers on `/about/publications`. See [Images][].
- The Editor role needs Sanity's Growth plan (15 USD per seat per month). The free plan has two roles, Administrator and Viewer.

## What the spike does

Three documents exist once each in the dataset, and the site reads them by fixed id.

| Document       | Fields in the spike                                                                                                            | Where it shows                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `homePage`     | Page title and description, hero headline (desktop lines, phone lines), introduction, button label and target, and credit line | The hero and the metadata of `/`                                |
| `navigation`   | Groups of links (label, address, shown in the header or the footer only), the header buttons, and the legal links              | The header menus and buttons, the footer columns and bottom row |
| `siteSettings` | Funder statement with links, contact email, contact heading, and contact button label                                          | The footer, and the contact address on `/ai-policy`             |

The code:

- `src/lib/cms/content.ts` holds the defaults, the query, and `parseSiteCopy`, which narrows Sanity's answer field by field. A field that is missing, empty, of the wrong type or past its limit keeps its default.
- `src/lib/cms/loader.ts` reads and caches the copy (`loadSiteCopy`) with `unstable_cache` and a 3 s timeout, as `src/lib/search/catalogueLoader.ts` reads the catalogue. Every render goes through the cached read, whether the CMS is on, off, or failing, so every page carries the cache tag and the period. A failed read is cached like a good one, which holds an instance with a cache entry to one request a minute while Sanity is down. Renders that start together on an empty cache each make the request.
- `src/lib/cms/webhook.ts`, behind `src/app/api/cms/revalidate/route.ts`, takes Sanity's webhook. Before reading the body it refuses a call with no signature and one signed more than 30 minutes from the present. It then reads at most 10 kB with `readBoundedText`, checks the signature with `@sanity/webhook`, and expires the `cms` cache tag.
- `SiteHeader` and `SiteFooter` are server components that load the copy and pass it to `Header` and `Footer`, which draw their menus, columns, and buttons from it. An editor adds, removes, reorders, and relabels links and sets where each leads: a path of the site, another website, or the contact email. A link is refused unless its address is a path that starts with one slash or an `https` address. `CmsLink` draws every such link, with router prefetch off for a path an editor typed, since it may be a page that reads the database or the graph on each render. Three things stay in the components. A group marked as documentation lists the docs corpus's own sections. A link to `/library` is read only inside a group, and shows only in the footer while `LIBRARY_ENABLED` is on. "Privacy settings" is a button of the consent banner.
- `cms/` is the Studio. It has three schema types, a structure that lists the three documents, and no way to create, duplicate, or delete one. Its validation calls the site's own predicates and limits from `src/lib/cms/content.ts`, so the Studio refuses what the site would replace with a default.
- `scripts/cms-seed.ts` prints the defaults as Sanity documents for `sanity dataset import`.

## Screenshots

Taken on a local build, signed in to the Studio as an Editor.

|               | Before                           | After                           |
| ------------- | -------------------------------- | ------------------------------- |
| Hero, desktop | ![](cms/before-hero-desktop.jpg) | ![](cms/after-hero-desktop.jpg) |
| Hero, tablet  | ![](cms/before-hero-tablet.jpg)  | ![](cms/after-hero-tablet.jpg)  |
| Hero, phone   | ![](cms/before-hero-phone.jpg)   | ![](cms/after-hero-phone.jpg)   |

| The field in the Studio        | The edit being made           | The navigation document        | A link being added            |
| ------------------------------ | ----------------------------- | ------------------------------ | ----------------------------- |
| ![](cms/studio-home-field.jpg) | ![](cms/studio-home-edit.jpg) | ![](cms/studio-navigation.jpg) | ![](cms/studio-link-edit.jpg) |

## Request flow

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

- **Where.** Only the server reads Sanity. The browser makes no request to Sanity.
- **What.** One GROQ query returns all three documents, with `perspective=published`. The dataset is public, so the read carries no token.
- **When.** A page render calls `loadSiteCopy`. The answer is cached for 60 seconds under the tag `cms`, and the rendered page is kept for the same period. An instance with a warm cache asks Sanity once a minute. Two renders that start on a cold cache each make the request.
- **Revalidation.** Sanity's webhook fires on create, update, and delete of the three document types and calls `POST /api/cms/revalidate`. The route verifies the signature and expires the tag. The next render reads Sanity again.
- **Which host.** The read goes to the live API (`<project>.api.sanity.io`). The API CDN can answer with the document as it was before the publish that fired the webhook.

## How fresh the site is

Each row is one measurement on `next build` and `next start` locally, with one instance.

| Path                                                   | Result                                                                                                                |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Publish with the webhook                               | The first request after the publish showed the new copy (0.3 s after it).                                             |
| Publish with the webhook turned off                    | The new copy showed 43 s after the publish. One request in between was served the old page.                           |
| A draft that is not published                          | Never shown. The public API does not return drafts.                                                                   |
| A build with no Sanity variables, served with them set | `/`, `/about`, `/ai-policy`, `/docs`, and `/data/roadmap` showed Sanity's copy 62 s after the server's first request. |

Two periods add up when no webhook arrives. The cached read lasts 60 seconds and a rendered page lasts 60 seconds, and a page rendered just before the read expires keeps the old copy for its own period. The bound is two minutes, plus the one request that triggers the render and is served the old page.

A new server instance starts with the pages built into the image. The image is built with no Sanity variables, so those pages hold the built-in copy, and Next serves a page past its period once more while it renders the new one. On each instance start (a new revision, a scale-out, a start from zero) the first request for each page therefore shows the built-in headline, menus, and footer, and the next request shows Sanity's. The last row of the table is this behaviour.

The table is about a full page load. A prerendered page tells the client router it may reuse the page for five minutes (`x-nextjs-stale-time: 300`), and the header and footer are a shared layout that a client-side navigation does not fetch again. A visitor with an open tab can see the old menus until a reload.

The webhook reaches one server instance, and each instance keeps its own cache. On a service with several instances the others pick the change up on the periodic refresh. See [Open questions][].

## When Sanity does not answer

| Situation                                                  | What the visitor sees                                                                                                                   |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| No project configured                                      | The built-in copy. No request is made.                                                                                                  |
| The document does not exist                                | The built-in copy.                                                                                                                      |
| A field is empty, missing, or past its limit               | That field's default. The other fields come from Sanity.                                                                                |
| Sanity answers an error or times out (3 s)                 | The last copy this instance read. Before its first good read, the built-in copy.                                                        |
| Sanity is down during the build                            | The build passes and prerenders the built-in copy.                                                                                      |
| An address is not an `https` address or a path of the site | In the funder statement the words show as plain text. A menu link is left out. The credit line and the hero button keep their defaults. |

A failed read logs `cms: the read failed` and is cached for the period, so the instance asks again a minute later. A publish that reaches the webhook expires the cached failure with the rest.

## Content model

The proposal for the full inventory keeps the spike's shape: page copy in singletons, repeated items in collections.

| Type                                                                                                               | Kind       | Holds                                                                        |
| ------------------------------------------------------------------------------------------------------------------ | ---------- | ---------------------------------------------------------------------------- |
| `siteSettings`                                                                                                     | Singleton  | Default SEO, funder statement, contact email and block, banner, and 404 copy |
| `navigation`                                                                                                       | Singleton  | The groups of links, the header buttons, and the legal links                 |
| `homePage`, `aboutPage`, `studioPage`, `libraryPage`, `publicationsPage`, `dataPage`, `sourcesPage`, `roadmapPage` | Singleton  | That page's headings, body copy, button labels, example chips, and prompts   |
| `publication`                                                                                                      | Collection | Title, authors, date, summary, cover, and file or link                       |
| `person`                                                                                                           | Collection | Authors of publications                                                      |
| `sourceProvenance`                                                                                                 | Collection | The editorial description and caveats of a curated source                    |
| `publisher`                                                                                                        | Collection | Name, short name, logo, and link of a data publisher                         |
| `legalPage`                                                                                                        | Collection | AI Transparency and other policy pages, with a last-updated date             |

Rules the spike follows and the full build would keep:

- **Every field is optional to the site.** The site's code holds a default for each, so a new field ships before its content exists and an empty document shows the built-in copy.
- **Limits live with the layout.** A field has a length limit where the design has a fixed box. The Studio states the limit and refuses to publish past it, and the site enforces it again when it reads.
- **Menus are content, and flags are code.** Editors own the links, their order, and their addresses. Feature flags (`LIBRARY_ENABLED`), the Docs menu, which comes from the docs corpus, and prefetch rules stay in the components.
- **One home for a value.** The contact email is one field. The contact button, any link of kind "contact email", and the AI policy page read it. The header and the footer read the same groups, so a label is edited once.
- **Data stays out.** Counts, source lists and Library artifacts come from the APIs and the database.

Long rich text (the About sections, the AI policy) needs a Portable Text renderer. The spike's funder statement is one paragraph with links, which `parseSiteCopy` narrows to runs of text. The full build would use `@portabletext/react` for the long-form fields.

## Where the Studio lives

| Option                                                 | For                                                                                                                       | Against                                                                                                                                                                                |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A folder in this repository (`cms/`), hosted by Sanity | A schema change, its reader, and its default go in one pull request. `prototypes/` is the precedent for a second package. | CI gains a Studio build and a deploy step.                                                                                                                                             |
| Its own repository, hosted by Sanity                   | The site's repository holds no Studio code.                                                                               | A field takes two pull requests in two repositories, merged in order.                                                                                                                  |
| A route inside the site                                | One deployment.                                                                                                           | `/studio` is the DFO Studio. The Studio's lockfile names 472 packages the site does not have, `styled-components` among them, and a route would tie a schema change to a site release. |

**The recommendation is the folder in this repository, deployed with `sanity deploy` to a `*.sanity.studio` address.** The Studio is a static app that talks to Sanity from the editor's browser, so the site serves none of it. `cms/` has its own `package.json` and lockfile and is excluded from the site's lint and typecheck.

An Administrator deploys the Studio. A new field goes into the schema, `SITE_COPY_QUERY`, `parseSiteCopy`, `DEFAULTS`, `LIMITS` when it has a bound, and the seed. The site change merges first, since the reader ignores a field it does not ask for, and the Studio deploy follows. `sanity deploy` needs a `studioHost` in `cms/sanity.cli.ts` once the hostname is chosen, and CI needs a job that typechecks and builds `cms/`, which the site's lint and typecheck leave out.

## Roles and plan

| Persona          | Sanity role   | Plan that has it | Tested                                                                                                                                       |
| ---------------- | ------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Developer, Admin | Administrator | Free and Growth  | Created the project, the datasets, and the webhook, invited a member, and imported the seed.                                                 |
| Editor           | Editor        | Growth           | Edited and published text, labels, links, and the contact address. Refused (401) the project's tokens, webhooks, CORS origins, and datasets. |
| Contributor      | Contributor   | Growth           | Not tested.                                                                                                                                  |

- The free plan has two roles, Administrator and Viewer. Growth has five and costs 15 USD per seat per month. Custom roles need Enterprise.
- An Editor cannot change the schema in the Studio. The schema is code in `cms/` and the Studio offers no control for it. Sanity enforces no schema on a write through its API, which is why the site narrows every answer it reads.
- The control on publishing is the list of people who hold the Editor role. Sanity has no approval step on Growth beyond the Contributor role, which drafts and cannot publish.

## Datasets, seeding, and first deploy

- **One project, two datasets.** `production` for the live site and `development` for the dev deployment and local work. Growth includes two datasets. Both are public, which means anyone can read published documents and nobody can read drafts or write without signing in.
- **Editors write in `production`.** Content does not flow from `development` to `production`. `development` exists to try schema changes. `sanity dataset export` and `import` copy `production` into `development` when a realistic copy is wanted.
- **First deploy.** With the variables unset the site shows its built-in copy. With them set and the dataset empty it renders the same copy, since every field falls back.
- **Seeding.** `node scripts/cms-seed.ts` prints the defaults as documents and `sanity dataset import --missing` writes the ones that do not exist. Editors then open the Studio on the current copy. A test asserts the seed reads back as the defaults.

## Draft, published, and preview

Sanity saves every keystroke to a draft, and Publish copies the draft over the published document. The site reads published documents only.

The spike has no preview. An editor sees a change on the site after publishing it. The recommendation is to build one in the full rollout, since an editor cannot tell from the Studio whether a headline fits the hero (see [Findings][]).

A preview in the full build would use Next's draft mode. A secret link from the Studio sets a cookie, and for that browser the site reads with `perspective=drafts` and a Viewer token, uncached. It adds one secret (`SANITY_READ_TOKEN`), one route, and Sanity's Presentation tool in the Studio. See [Open questions][].

## Settings and secrets

| Name                       | Where                                  | Secret | Value                                                                                  |
| -------------------------- | -------------------------------------- | ------ | -------------------------------------------------------------------------------------- |
| `SANITY_PROJECT_ID`        | Site: local, Cloud Run                 | No     | The project's id. Unset turns the CMS off.                                             |
| `SANITY_DATASET`           | Site: local, Cloud Run                 | No     | `development` or `production`. Defaults to `production`.                               |
| `SANITY_WEBHOOK_SECRET`    | Site: local, Cloud Run. Sanity webhook | Yes    | A random string shared with the webhook. Unset makes `/api/cms/revalidate` answer 404. |
| `SANITY_STUDIO_PROJECT_ID` | Studio: local, CI build                | No     | The project's id. Built into the Studio's JavaScript.                                  |
| `SANITY_STUDIO_DATASET`    | Studio: local, CI build                | No     | The dataset the Studio edits.                                                          |
| `SANITY_AUTH_TOKEN`        | CI, when CI deploys the Studio         | Yes    | A deploy token, read by `sanity deploy`.                                               |
| `SANITY_READ_TOKEN`        | Site, only with preview                | Yes    | A Viewer token that reads drafts.                                                      |

The site reads its variables on the server when it renders, and none is exposed to the browser. The image is built with none of them set, so its prerendered pages hold the built-in copy. Each of those pages carries the 60-second period, so a revision that has the variables renders them again with Sanity's copy within a minute of its first request, and a revision without them goes back to the built-in copy the same way. The site holds no token that can write to Sanity.

Sanity itself holds the project id, two datasets, one webhook per site environment (URL, dataset, filter `_type in ["homePage", "navigation", "siteSettings"]`, projection `{_id, _type}`, the secret), and a CORS origin for each address the Studio is served from. These were set by hand in the spike. Sanity has no first-party Terraform provider, so the proposal is a checked-in script that creates the webhook and the origins through Sanity's API, run by an Administrator.

## Rollout and rollback

1. Merge the reader. With no variables set, production shows its built-in copy, and its prerendered pages take the 60-second period.
2. `infra` adds the three site variables to the dev service. Seed the `development` dataset. Check the dev site.
3. Deploy the Studio. Add the dev webhook.
4. Repeat for production with the `production` dataset: seed, set the variables, add the webhook.
5. Invite the editors.

Between a deploy and the seeding, the site shows its built-in copy.

Rollback is removing `SANITY_PROJECT_ID` from the service. The next revision makes no request to Sanity and shows the built-in copy within a minute. A bad edit is rolled back in the Studio, which keeps each document's history.

## Images

The spike has no image field. An image field on Home, with upload, replace, and alternative text, has no page to land on. Home shows no image. Its hero is text over a drawn map and an animation, and the sections below it are text, live Studio cards, and icons. A `BuiltWith` section with three cover images exists in the code and is not mounted. The site's only images are the two publication covers on `/about/publications`, which are files in `public/`.

Publication covers are the place for the first image field in the full build. The `publication` type in [Content model][] carries one.

Sanity's image field was tried against this project with a trial field that the spike does not keep. It showed four things the full build can rely on or has to handle:

- A required alternative text blocks publishing until it is filled.
- The file picker offers the types the schema accepts. A file of another type forced in is refused with "Upload failed. See the console for more information."
- A 9 MB, 2000 by 1500 PNG uploaded, and Sanity's CDN served it at 80 px tall as a 345-byte AVIF. The CDN serves an SVG as uploaded, at any size.
- An image is served from `cdn.sanity.io`, so a page that shows one makes the visitor's browser call a third party. The site self-hosts its fonts and loads analytics only after consent.

## Findings

- **The hero clips a long headline on desktop.** Its panel has a fixed height there. At 1440 by 900 and 1280 by 720, two rows of headline fit above an introduction of five lines, and a third row is cut off at the top (by 7 px for three rows, by whole lines beyond that). The limits are two lines of 20 characters and an introduction of 240 characters, which left 13 px of room at 1280 by 720. A line of wide letters can wrap within its 20 characters. On a tablet and a phone the panel grows with its text.
- **The headline has two breakings.** The design breaks it differently on a phone, so the Studio has two fields, and an editor who changes one has to change the other. The Studio says so on the field. The site reads the phone's lines only beside a headline it accepted.
- **The header holds short labels.** A group's label and a button's label are limited to 14 characters, and a link's to 18. At 820 px wide, two menus and two buttons of 24 characters each ran under the logo, and a row of the header's dropdown holds 19 letters on one line.
- **A read just after a write can be the earlier document.** A read made within a second of a write to Sanity returned the document as it was before, and the site cached it for its period. Each publish through Sanity's own webhook arrived after the new document was readable. The two-minute bound covers the case when it does not.
- **The tagline lives in three more places.** The link-preview image (`app/opengraph-image.tsx`), its alternative text, and the default description state it in code. Editing the hero leaves them as they are.
- **Every page under the site header and footer revalidates each minute.** That is 115 of the build's 228 prerendered entries, the docs pages among them, whether the CMS is on or off. They carry `s-maxage=60, stale-while-revalidate=31535940`, where most carried no expiry and Home carried five minutes. A cache in front of the site that honours the header can hold a page for longer than a minute after a publish.
- **The contact address has two more homes.** The footer, every link of kind "contact email", and the AI policy page read it from the CMS. The docs page `/docs/skills/dfo-faq` states the address in its own text, which comes from the docs corpus, and the prototypes app draws the same header and footer from its own build with the built-in address and labels.
- **A build during an outage passes.** A build with Sanity unreachable logged 41 warnings and prerendered every page with the built-in copy and the same 60-second period.
- **Two editors share one draft.** A change to a draft by a second account appeared in the first one's open Studio without a reload. Publish by either publishes that shared draft. Sanity's presence indicators were not observed, since the second account wrote through the API.
- **A label can live in two places.** "Get Data" is a link of the Data group and a header button, so relabelling it takes two edits. The sections of the Docs menu take their labels from the docs corpus.
- **The signature check is the package's.** `@sanity/webhook` compares the two signatures with `!==`. The repository's own HMAC checks compare in constant time (`src/lib/proxy/visitor.ts`, `src/lib/auth/keyTag.ts`). The check is about 15 lines with `node:crypto`.

## Test plan

Run locally against a throwaway Sanity project on the Growth trial, with one Administrator and one Editor account.

Passed:

- `just check`: provenance, lint, typecheck, 4,518 tests, build, and the 32 Studio replays.
- As an Editor in the Studio: change the hero headline and button label, the contact address, and the funder statement with a new link in it, add a legal link to another website, publish each, and see each on the site. The address showed in the footer and on `/ai-policy`, and the new link opened in a new tab from the footer of `/`.
- A required field left empty is refused at publish with "There are validation errors that need to be fixed before this document can be published."
- A webhook sent by Sanity itself to the local server, on the dev server and on a production build.
- The route refuses a wrong secret, a changed body, and a missing signature with 401, and answers 404 with no secret set. Unit tests cover those, a signature older than 30 minutes, and a body over 10 kB (413).
- The periodic refresh alone, on a production build.
- A build with no Sanity variables, served with them set, as the Docker image is built and run.
- A build and a server with a project id that does not exist. The build passes and every page shows the built-in copy.
- The parser, the cache, the cached failure, the last-copy fallback, and the webhook, in 25 unit tests in `src/lib/cms/test`.
- The limits at their bounds. A two-line headline with a 240-character introduction left the hero unclipped at 1440 by 900 and 1280 by 720. Four groups of eight links, link labels of 24 characters (six past the limit), 14-character group and button labels, four legal links, a 180-character contact heading, and a 600-character funder statement left no overlap in the header and nothing past the page's or the footer's edge at 1440, 1280, 1024, 820, and 390 px wide.

Not tested, and why:

- **Several server instances.** The local server is one process.
- **A cache in front of the site.** There is no Cloudflare locally.
- **The Contributor role, and an Editor trying to deploy a Studio.** One low-privilege account was available, and no Studio was deployed.
- **`sanity deploy`.** It publishes the Studio at a public address, which waits for the hosting decision. The Studio was built with `sanity build` and run with `sanity dev`.
- **An image on a page.** The spike has no image field. See [Images][].
- **A network failure to Sanity on a running server.** The unknown-project test exercises an HTTP error on a real server. A timeout and a refused connection are covered by unit tests with a stubbed `fetch`.
- **Sanity's retry of a failed webhook.** The 30-minute limit on a signature's age rests on Sanity's documented retry window.
- **Signing out mid-edit.** That is Sanity's own behaviour. Drafts are saved on Sanity's side as they are typed.
- **Document history and restore.** That is Sanity's own feature. Its retention period depends on the plan and is unverified here.

## Requests to ONE Data

1. **A Sanity project owned by ONE Data**, on the Growth plan, with `production` and `development` datasets, and Administrator access for the developers. The spike ran on a throwaway project.
2. **The editors.** Who edits the site, and how many Editor seats that makes. Each is 15 USD per month.
3. **Three settings on each Cloud Run service** through `infra`: `SANITY_PROJECT_ID`, `SANITY_DATASET`, and `SANITY_WEBHOOK_SECRET` as a secret.
4. **An address Sanity can reach** for each environment's `/api/cms/revalidate`, or word that the dev service is closed to the internet.
5. **A decision on who deploys the Studio**, a person or CI, the hostname it is served from, and a deploy token if CI does.
6. **A run on the dev deployment.** Several instances, a start from zero, and Cloudflare in front are untested (see [Test plan][]). Either access to the dev service's logs and settings, or a run of the test plan there by the maintainers.
7. **An answer to [Open questions][] 1, 2, and 14** before the full build starts, since they decide how the reader caches and whether the image is built with the project id.

## Open questions

1. **How fast is "live"?** A webhook gives seconds on the instance it reaches and up to two minutes on the others. A new instance serves the built-in copy on the first request of each page. Is that acceptable, or does the site need one of the options in question 14?
2. **How many instances does each service run, and is HTML cached at Cloudflare?** Both decide what "live" means in production.
3. **Preview before publish.** Build it in the full rollout, or leave it out and rely on limits?
4. **The hero and long headlines.** Keep the two-line limit, or change the hero so its panel grows?
5. **Should the link-preview image and description follow the hero copy,** or stay fixed in code?
6. **Typed paths.** An editor types the path of an internal link, and a path that names no page leads to the 404 page. Should the Studio offer the site's routes as a list instead?
7. **The first image field.** Publication covers are the site's only images. Is that the place to start, or is an image planned for Home?
8. **Interface microcopy.** Placeholders, empty states, and error messages in Studio and Get Data. Do they live in the CMS or in code?
9. **Approval.** Is the list of Editors the control, or does policy copy need a Contributor who drafts and an Editor who publishes?
10. **History.** How long must an old version stay restorable? Sanity's retention depends on the plan.
11. **Languages.** Is any copy needed in a language other than English? The schema is cheaper to shape for it before the content exists.
12. **Infrastructure as code.** Does `infra` manage the Sanity project, its webhook, and its CORS origins, or does the script proposed under [Settings and secrets][] do?
13. **Images from Sanity's CDN.** Once a page shows an image from Sanity, is a request from the visitor's browser to `cdn.sanity.io` acceptable, or should the site serve the files itself?
14. **The minute-long period on every page, and the first view of a new instance.** The period is what lets a revision turn the CMS on and off with no rebuild. Its costs are 115 pages that render again each minute with the CMS off, and a first request per page per instance that shows the copy built into the image. Two alternatives exist. Passing the project id and dataset to the image build keeps pages without the CMS fully static, makes the built-in page hold the copy as of the build, and ties the switch to a rebuild. Setting `expireTime` in `next.config.ts` makes a page older than it render before it is served, and is untried.

## Run it locally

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

[Summary]: #summary
[What the spike does]: #what-the-spike-does
[Screenshots]: #screenshots
[Request flow]: #request-flow
[How fresh the site is]: #how-fresh-the-site-is
[When Sanity does not answer]: #when-sanity-does-not-answer
[Content model]: #content-model
[Where the Studio lives]: #where-the-studio-lives
[Roles and plan]: #roles-and-plan
[Datasets, seeding, and first deploy]: #datasets-seeding-and-first-deploy
[Draft, published, and preview]: #draft-published-and-preview
[Settings and secrets]: #settings-and-secrets
[Rollout and rollback]: #rollout-and-rollback
[Images]: #images
[Findings]: #findings
[Test plan]: #test-plan
[Requests to ONE Data]: #requests-to-one-data
[Open questions]: #open-questions
[Run it locally]: #run-it-locally
